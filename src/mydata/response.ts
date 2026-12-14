import { XMLParser } from 'fast-xml-parser';
import { BadResponseError } from '../errors.ts';

// parseTagValue: false keeps every value a string. With the default, a VAT
// number like "012345678" becomes the number 12345678 and an "aa" of "007"
// becomes 7 — silently wrong data.
const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
});

export function parseXml(xml: string): Record<string, unknown> {
  try {
    return parser.parse(xml) as Record<string, unknown>;
  } catch (err) {
    throw new BadResponseError('MYDATA_BAD_RESPONSE', 'The response is not valid XML', { cause: err });
  }
}

/** A single element comes back as an object, several as an array: always get an array. */
export function list<T = Record<string, unknown>>(value: unknown): T[] {
  if (value === undefined || value === null || value === '') return [];
  return (Array.isArray(value) ? value : [value]) as T[];
}

/** Text of a parsed XML leaf, or null for a missing/empty/complex element. */
export function str(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return null;
  const s = String(value).trim();
  return s === '' ? null : s;
}

export interface MyDataErrorItem {
  code: string;
  message: string;
}

export interface SendResult {
  /** Position of the document in the request (0-based). */
  index: number;
  /** "Success", "ValidationError", "TechnicalError", "XMLSyntaxError". */
  statusCode: string;
  ok: boolean;
  invoiceUid: string | null;
  invoiceMark: string | null;
  qrUrl: string | null;
  /** Present on cancellations. */
  cancellationMark: string | null;
  errors: MyDataErrorItem[];
}

/** ResponseDoc → one result per document, in request order. */
export function parseResponseDoc(xml: string): SendResult[] {
  const root = parseXml(xml)['ResponseDoc'] as Record<string, unknown> | undefined;
  if (!root) throw new BadResponseError('MYDATA_BAD_RESPONSE', 'No ResponseDoc in the response');
  return list(root['response']).map((r, i) => {
    const statusCode = str(r['statusCode']) ?? '';
    const errors = list((r['errors'] as Record<string, unknown> | undefined)?.['error']).map((e) => ({
      code: str(e['code']) ?? '',
      message: str(e['message']) ?? '',
    }));
    const index = Number(str(r['index']) ?? i + 1) - 1;
    return {
      index: Number.isInteger(index) && index >= 0 ? index : i,
      statusCode,
      ok: statusCode === 'Success' && errors.length === 0,
      invoiceUid: str(r['invoiceUid']),
      invoiceMark: str(r['invoiceMark']),
      qrUrl: str(r['qrUrl']),
      cancellationMark: str(r['cancellationMark']),
      errors,
    };
  });
}

export interface TransmittedDoc {
  mark: string | null;
  uid: string | null;
  issuerVat: string | null;
  counterpartVat: string | null;
  counterpartCountry: string | null;
  series: string | null;
  aa: string | null;
  issueDate: string | null;
  invoiceType: string | null;
  totalNetValue: string | null;
  totalVatAmount: string | null;
  totalGrossValue: string | null;
  /** MARK of the cancellation, when the document was cancelled. */
  cancelledByMark: string | null;
}

export interface ContinuationToken {
  nextPartitionKey: string;
  nextRowKey: string;
}

export interface CancelledDoc {
  /** MARK of the document that was cancelled. */
  invoiceMark: string | null;
  cancellationMark: string | null;
  cancellationDate: string | null;
}

export interface DocsPage {
  docs: TransmittedDoc[];
  /** Cancellations in the same MARK range. A cancelled document may be on an earlier page. */
  cancellations: CancelledDoc[];
  /** Present when there are more pages: pass it back to get the next one. */
  continuationToken: ContinuationToken | null;
}

/** RequestedDoc (RequestTransmittedDocs / RequestDocs) → documents + paging token. */
export function parseRequestedDoc(xml: string): DocsPage {
  const root = parseXml(xml)['RequestedDoc'] as Record<string, unknown> | undefined;
  if (!root) throw new BadResponseError('MYDATA_BAD_RESPONSE', 'No RequestedDoc in the response');
  const invoices = list((root['invoicesDoc'] as Record<string, unknown> | undefined)?.['invoice']);
  const docs = invoices.map((inv) => {
    const h = (inv['invoiceHeader'] ?? {}) as Record<string, unknown>;
    const s = (inv['invoiceSummary'] ?? {}) as Record<string, unknown>;
    const issuer = (inv['issuer'] ?? {}) as Record<string, unknown>;
    const cp = (inv['counterpart'] ?? {}) as Record<string, unknown>;
    return {
      mark: str(inv['mark']),
      uid: str(inv['uid']),
      issuerVat: str(issuer['vatNumber']),
      counterpartVat: str(cp['vatNumber']),
      counterpartCountry: str(cp['country']),
      series: str(h['series']),
      aa: str(h['aa']),
      issueDate: str(h['issueDate']),
      invoiceType: str(h['invoiceType']),
      totalNetValue: str(s['totalNetValue']),
      totalVatAmount: str(s['totalVatAmount']),
      totalGrossValue: str(s['totalGrossValue']),
      cancelledByMark: str(inv['cancelledByMark']),
    };
  });
  const cancellations = list((root['cancelledInvoicesDoc'] as Record<string, unknown> | undefined)?.['cancelledInvoice']).map((c) => ({
    invoiceMark: str(c['invoiceMark']),
    cancellationMark: str(c['cancellationMark']),
    cancellationDate: str(c['cancellationDate']),
  }));
  const token = root['continuationToken'] as Record<string, unknown> | undefined;
  const nextPartitionKey = str(token?.['nextPartitionKey']);
  const nextRowKey = str(token?.['nextRowKey']);
  return {
    docs,
    cancellations,
    continuationToken: nextPartitionKey && nextRowKey ? { nextPartitionKey, nextRowKey } : null,
  };
}
