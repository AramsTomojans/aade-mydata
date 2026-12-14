// Regression tests for the issues found in the pre-release review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AadeError, buildInvoicesDoc, checkVies, ConfigError, MyDataClient, parseGsisResponse, serviceSaleRule, TimeoutError,
  VatNotFoundError, type FetchLike, type InvoiceInput,
} from '../src/index.ts';
import { parseXml } from '../src/mydata/response.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const creds = { userId: 'demo-user', subscriptionKey: 'demo-key' };

function receipt(patch: (inv: InvoiceInput) => void = () => {}): InvoiceInput {
  const inv: InvoiceInput = {
    issuer: { vatNumber: '012345670' },
    header: { series: 'A', aa: 1, issueDate: '2026-12-14', invoiceType: '11.1' },
    paymentMethods: [{ type: 3 }],
    lines: [{ netValue: 10, vatAmount: 2.4, vatCategory: 1, incomeClassification: [{ type: 'E3_561_003', category: 'category1_1' }] }],
  };
  patch(inv);
  return inv;
}

test('issue date is the day in Greece, whatever the server time zone', () => {
  // 22:30 UTC on 13.12 is 00:30 on 14.12 in Athens.
  const xml = buildInvoicesDoc([receipt((i) => { i.header.issueDate = new Date('2026-12-13T22:30:00Z'); })]);
  assert.match(xml, /<issueDate>2026-12-14<\/issueDate>/);
  // Summer time: 21:30 UTC on 30.06 is 00:30 on 01.07 in Athens.
  assert.match(buildInvoicesDoc([receipt((i) => { i.header.issueDate = new Date('2026-06-30T21:30:00Z'); })]), /<issueDate>2026-07-01<\/issueDate>/);
});

test('impossible dates are rejected', () => {
  assert.throws(() => buildInvoicesDoc([receipt((i) => { i.header.issueDate = '2026-02-30'; })]), { code: 'BAD_DATE' });
  assert.throws(() => buildInvoicesDoc([receipt((i) => { i.header.issueDate = '2026-13-01'; })]), { code: 'BAD_DATE' });
});

test('negative amounts are rejected (credit notes carry positive amounts)', () => {
  assert.throws(() => buildInvoicesDoc([receipt((i) => { i.lines[0]!.netValue = -10; })]), { code: 'NEGATIVE_AMOUNT' });
  assert.throws(() => buildInvoicesDoc([receipt((i) => { i.paymentMethods = [{ type: 3, amount: 20 }, { type: 7, amount: -7.6 }]; })]), { code: 'NEGATIVE_AMOUNT' });
});

test('foreign currency needs an exchange rate, which goes right after currency', () => {
  assert.throws(() => buildInvoicesDoc([receipt((i) => { i.header.currency = 'USD'; })]), { code: 'EXCHANGE_RATE_REQUIRED' });
  const xml = buildInvoicesDoc([receipt((i) => { i.header.currency = 'usd'; i.header.exchangeRate = 1.08; })]);
  assert.match(xml, /<currency>USD<\/currency>\n\s*<exchangeRate>1.08<\/exchangeRate>/);
  assert.doesNotMatch(buildInvoicesDoc([receipt()]), /exchangeRate/);
});

test('characters XML 1.0 forbids are stripped, so the document still parses', () => {
  const xml = buildInvoicesDoc([receipt((i) => { i.lines[0]!.lineComments = 'Coffee\u0001\u000B ok'; })]);
  assert.match(xml, /<lineComments>Coffee ok<\/lineComments>/);
  assert.doesNotThrow(() => parseXml(xml));
});

test('send/cancel cut off by a timeout: outcome unknown; reads: not', async () => {
  const hang: FetchLike = (_u, init) => new Promise((_r, reject) => {
    const keep = setTimeout(() => { reject(new Error('timeout never fired')); }, 1_000);
    init.signal?.addEventListener('abort', () => { clearTimeout(keep); reject(init.signal!.reason); });
  });
  const client = new MyDataClient({ ...creds, timeoutMs: 20, fetch: hang });
  await assert.rejects(client.sendInvoices('<InvoicesDoc/>'), (e: unknown) => e instanceof TimeoutError && e.outcomeUnknown);
  await assert.rejects(client.cancelInvoice('400001234567890'), (e: unknown) => e instanceof TimeoutError && e.outcomeUnknown);
  await assert.rejects(client.testConnection(), (e: unknown) => e instanceof TimeoutError && !e.outcomeUnknown);
});

test('a connection reset while reading the body is a typed error', async () => {
  const broken: FetchLike = async () => new Response(new ReadableStream({ start(c) { c.error(new Error('ECONNRESET')); } }));
  const client = new MyDataClient({ ...creds, fetch: broken });
  await assert.rejects(client.sendInvoices('<InvoicesDoc/>'), (e: unknown) => e instanceof AadeError && e.code === 'MYDATA_UNREACHABLE' && e.outcomeUnknown);
});

test('results come back in request order and must match the number of documents', async () => {
  const reversed = fixture('send-success.xml').replace(/<response>[\s\S]*?<\/response>\s*(<response>[\s\S]*?<\/response>)/, (m, second: string) => `${second}${m.replace(second, '')}`);
  const client = new MyDataClient({ ...creds, fetch: async () => new Response(reversed) });
  const results = await client.sendInvoices('<InvoicesDoc/>');
  assert.deepEqual(results.map((r) => r.index), [0, 1]);
  await assert.rejects(client.sendInvoices([receipt()]), { code: 'MYDATA_BAD_RESPONSE' });
});

test('missing credentials are a ConfigError', () => {
  assert.throws(() => new MyDataClient({ userId: '', subscriptionKey: '' }), ConfigError);
});

test('document queries: filters and dates in the format myDATA expects', async () => {
  const urls: string[] = [];
  const client = new MyDataClient({ ...creds, fetch: async (url) => { urls.push(url); return new Response(fixture('transmitted-docs.xml')); } });
  await client.requestTransmittedDocs({ mark: 5, maxMark: 9, dateFrom: '2026-12-01', dateTo: new Date('2026-12-13T22:30:00Z'), counterpartVatNumber: '800123456', invoiceType: '2.1' });
  await client.requestDocs({ counterpartVatNumber: '800123456' });
  const q = new URL(urls[0]!).searchParams;
  assert.deepEqual([q.get('mark'), q.get('maxMark'), q.get('dateFrom'), q.get('dateTo'), q.get('receiverVatNumber'), q.get('invType')],
    ['5', '9', '01/12/2026', '14/12/2026', '800123456', '2.1']);
  assert.equal(new URL(urls[1]!).searchParams.get('counterVatNumber'), '800123456');
  await assert.rejects(client.requestDocs({ dateFrom: '2026-02-30' }), ConfigError);
});

test('cancellations in RequestedDoc are returned', async () => {
  const xml = fixture('transmitted-docs.xml').replace('</invoicesDoc>', '</invoicesDoc><cancelledInvoicesDoc><cancelledInvoice><invoiceMark>400000000000001</invoiceMark><cancellationMark>400000000000009</cancellationMark><cancellationDate>2026-12-02</cancellationDate></cancelledInvoice></cancelledInvoicesDoc>');
  const client = new MyDataClient({ ...creds, fetch: async () => new Response(xml) });
  const page = await client.requestTransmittedDocs();
  assert.deepEqual(page.cancellations, [{ invoiceMark: '400000000000001', cancellationMark: '400000000000009', cancellationDate: '2026-12-02' }]);
});

test('VIES: an error body or a non-2xx status means unavailable, never invalid', async () => {
  const r500 = await checkVies('DE', '123456789', { fetch: async () => new Response(JSON.stringify({ errorWrappers: [{ error: 'MS_MAX_CONCURRENT_REQ' }] }), { status: 500 }) });
  assert.deepEqual([r500.available, r500.valid, r500.reason], [false, false, 'MS_MAX_CONCURRENT_REQ']);
  const r503 = await checkVies('DE', '123456789', { fetch: async () => new Response('<html>down</html>', { status: 503 }) });
  assert.deepEqual([r503.available, r503.reason], [false, 'HTTP_503']);
  const weird = await checkVies('DE', '123456789', { fetch: async () => new Response('{}') });
  assert.deepEqual([weird.available, weird.reason], [false, 'BAD_RESPONSE']);
});

test('VIES never throws on odd input, and strips GR/EL prefixes', async () => {
  const odd = await checkVies('(', 'x');
  assert.deepEqual([odd.available, odd.reason], [false, 'BAD_INPUT']);
  let asked = '';
  await checkVies('GR', 'GR 012345670', { fetch: async (url) => { asked = url; return new Response(JSON.stringify({ isValid: true })); } });
  assert.match(asked, /\/ms\/EL\/vat\/012345670$/);
});

test('serviceSaleRule: EL is Greece, and the category follows the rate', () => {
  assert.equal(serviceSaleRule({ country: 'EL' }).invoiceType, '2.1');
  assert.equal(serviceSaleRule({ country: 'el' }).vatRate, 24);
  const island = serviceSaleRule({ country: 'GR', standardRate: 17 });
  assert.deepEqual([island.vatCategory, island.vatRate], [4, 17]);
  assert.throws(() => serviceSaleRule({ country: 'GR', standardRate: 21 }), { code: 'UNKNOWN_VAT_RATE' });
});

test("GSIS: a problem with the caller's own VAT number is not 'customer not found'", () => {
  const xml = fixture('gsis-not-found.xml').replace('RG_WS_PUBLIC_TAXPAYER_NF', 'RG_WS_PUBLIC_AFM_CALLED_BY_NOT_FOUND');
  assert.throws(() => parseGsisResponse(xml), (e: unknown) => e instanceof AadeError && !(e instanceof VatNotFoundError));
  assert.throws(() => parseGsisResponse(fixture('gsis-not-found.xml')), VatNotFoundError);
});
