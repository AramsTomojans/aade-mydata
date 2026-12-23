import { AadeError, BadResponseError, ConfigError } from '../errors.ts';
import { athensDate, isCalendarDate } from '../date.ts';
import { type FetchLike, request } from '../http.ts';
import { buildInvoicesDoc, type InvoiceInput } from './invoice.ts';
import { type ContinuationToken, type DocsPage, parseRequestedDoc, parseResponseDoc, type SendResult, type TransmittedDoc } from './response.ts';

export const MYDATA_BASE_URLS = {
  /** Sandbox. Register at https://mydata-dev-register.azurewebsites.net */
  dev: 'https://mydataapidev.aade.gr',
  prod: 'https://mydatapi.aade.gr/myDATA',
} as const;

export interface MyDataClientOptions {
  /** The myDATA username (aade-user-id). */
  userId: string;
  /** The subscription key issued with the username. */
  subscriptionKey: string;
  /** "dev" (sandbox) or "prod". Default "dev", so a misconfigured app cannot issue real invoices. */
  env?: keyof typeof MYDATA_BASE_URLS;
  /** Override the base URL entirely (e.g. a proxy). Takes precedence over env. */
  baseUrl?: string;
  /** Default 20 000 ms. */
  timeoutMs?: number;
  /** Inject a fetch implementation (tests, proxies). Default: global fetch. */
  fetch?: FetchLike;
}

export interface CancelResult {
  ok: boolean;
  statusCode: string;
  cancellationMark: string | null;
  errors: { code: string; message: string }[];
}

export interface DocsQuery {
  /** Return documents with a MARK greater than this. Default 0 (everything). */
  mark?: string | number;
  /** Only documents with a MARK up to this one. */
  maxMark?: string | number;
  /** Issue date range, inclusive. "YYYY-MM-DD" or a Date (taken as the day in Greece). */
  dateFrom?: string | Date;
  dateTo?: string | Date;
  /** Only documents with this counterpart VAT number. */
  counterpartVatNumber?: string;
  /** Only this document type, e.g. "1.1". */
  invoiceType?: string;
  /** Paging token from the previous page. */
  continuationToken?: ContinuationToken | null;
}

/**
 * Client for the myDATA REST API (ERP channel).
 *
 * Validation problems are returned, not thrown: HTTP 200 from SendInvoices
 * does not mean the invoice was accepted. Check `ok` / `statusCode` on every
 * result.
 */
export class MyDataClient {
  readonly baseUrl: string;
  private readonly userId: string;
  private readonly subscriptionKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(options: MyDataClientOptions) {
    if (!options?.userId || !options?.subscriptionKey) {
      throw new ConfigError('MYDATA_NOT_CONFIGURED', 'userId and subscriptionKey are required');
    }
    this.userId = options.userId;
    this.subscriptionKey = options.subscriptionKey;
    this.baseUrl = (options.baseUrl ?? MYDATA_BASE_URLS[options.env ?? 'dev']).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
  }

  /**
   * Send one or more documents. Accepts ready XML or builder input.
   * Returns a result per document, in request order.
   *
   * On TimeoutError (or any error with `outcomeUnknown`) the documents may
   * have been registered. Look them up with requestTransmittedDocs before
   * sending again, and never re-send under a new series/aa.
   */
  async sendInvoices(invoices: InvoiceInput[] | string): Promise<SendResult[]> {
    const xml = typeof invoices === 'string' ? invoices : buildInvoicesDoc(invoices);
    const { body } = await this.call('POST', '/SendInvoices', xml, true);
    const results = parseResponseDoc(body).sort((a, b) => a.index - b.index);
    if (results.length === 0) throw new BadResponseError('MYDATA_BAD_RESPONSE', 'ResponseDoc has no results');
    if (typeof invoices !== 'string' && results.length !== invoices.length) {
      throw new BadResponseError('MYDATA_BAD_RESPONSE', `Sent ${invoices.length} documents, got ${results.length} results`);
    }
    return results;
  }

  /** Convenience for the common single-document case. */
  async sendInvoice(invoice: InvoiceInput): Promise<SendResult> {
    const [result] = await this.sendInvoices([invoice]);
    return result as SendResult;
  }

  /**
   * Cancel a document by MARK, without a replacement.
   *
   * myDATA does not refuse a second cancellation of the same MARK: it issues
   * another cancellationMark. Guard against repeats on your side.
   */
  async cancelInvoice(mark: string): Promise<CancelResult> {
    if (!/^\d+$/.test(String(mark ?? ''))) {
      throw new AadeError('MYDATA_BAD_MARK', `"${mark}" is not a MARK`);
    }
    const { body } = await this.call('POST', `/CancelInvoice?mark=${encodeURIComponent(mark)}`, undefined, true);
    const [first] = parseResponseDoc(body);
    if (!first) throw new BadResponseError('MYDATA_BAD_RESPONSE', 'ResponseDoc has no results');
    return {
      ok: first.ok && first.cancellationMark !== null,
      statusCode: first.statusCode,
      cancellationMark: first.cancellationMark,
      errors: first.errors,
    };
  }

  /** Documents you transmitted, one page at a time. */
  async requestTransmittedDocs(query: DocsQuery = {}): Promise<DocsPage> {
    const { body } = await this.call('GET', `/RequestTransmittedDocs?${docsQuery(query, 'receiverVatNumber')}`);
    return parseRequestedDoc(body);
  }

  /** Documents other businesses issued to you, one page at a time. */
  async requestDocs(query: DocsQuery = {}): Promise<DocsPage> {
    const { body } = await this.call('GET', `/RequestDocs?${docsQuery(query, 'counterVatNumber')}`);
    return parseRequestedDoc(body);
  }

  /** Walk every page of transmitted documents. Takes the same filters as requestTransmittedDocs, or just a MARK to start after. */
  allTransmittedDocs(query: DocsQuery | string | number = {}): AsyncGenerator<TransmittedDoc> {
    return walkPages((q) => this.requestTransmittedDocs(q), typeof query === 'object' ? query : { mark: query });
  }

  /** Walk every page of documents other businesses issued to you. Takes the same filters as requestDocs. */
  allDocs(query: DocsQuery = {}): AsyncGenerator<TransmittedDoc> {
    return walkPages((q) => this.requestDocs(q), query);
  }

  /**
   * Check the credentials without touching any data: asks for documents above
   * a MARK that cannot exist. Resolves true, or throws AuthError.
   */
  async testConnection(): Promise<true> {
    await this.call('GET', '/RequestTransmittedDocs?mark=999999999999998');
    return true;
  }

  private call(method: 'GET' | 'POST', path: string, body?: string, changesData = false) {
    const headers: Record<string, string> = {
      'aade-user-id': this.userId,
      'ocp-apim-subscription-key': this.subscriptionKey,
    };
    if (body !== undefined) headers['content-type'] = 'text/xml; charset=utf-8';
    return request({
      url: this.baseUrl + path,
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      timeoutMs: this.timeoutMs,
      fetch: this.fetchImpl,
      service: 'MYDATA',
      changesData,
    });
  }
}

// The filters go with every page request, not only the first one.
async function* walkPages(fetchPage: (query: DocsQuery) => Promise<DocsPage>, query: DocsQuery): AsyncGenerator<TransmittedDoc> {
  let token = query.continuationToken ?? null;
  do {
    const page = await fetchPage({ ...query, continuationToken: token });
    yield* page.docs;
    token = page.continuationToken;
  } while (token);
}

// myDATA wants dates in the query as dd/MM/yyyy.
function queryDate(value: string | Date, field: string): string {
  const iso = typeof value === 'string' ? value : athensDate(value);
  if (!isCalendarDate(iso)) throw new ConfigError('MYDATA_BAD_QUERY', `${field} "${iso}" is not a real date in YYYY-MM-DD`);
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

// The counterpart filter has a different name in the two endpoints.
function docsQuery(query: DocsQuery, counterpartParam: 'receiverVatNumber' | 'counterVatNumber'): string {
  const params = new URLSearchParams({ mark: String(query.mark ?? 0) });
  if (query.maxMark !== undefined) params.set('maxMark', String(query.maxMark));
  if (query.dateFrom !== undefined) params.set('dateFrom', queryDate(query.dateFrom, 'dateFrom'));
  if (query.dateTo !== undefined) params.set('dateTo', queryDate(query.dateTo, 'dateTo'));
  if (query.counterpartVatNumber) params.set(counterpartParam, query.counterpartVatNumber);
  if (query.invoiceType) params.set('invType', query.invoiceType);
  if (query.continuationToken) {
    params.set('nextPartitionKey', query.continuationToken.nextPartitionKey);
    params.set('nextRowKey', query.continuationToken.nextRowKey);
  }
  return params.toString();
}
