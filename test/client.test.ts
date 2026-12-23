import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AuthError,
  checkVies,
  HttpError,
  InvoiceType,
  lookupVatNumber,
  MyDataClient,
  TimeoutError,
  VatNotFoundError,
  type FetchLike,
} from '../src/index.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

interface Call { url: string; init: RequestInit }

function fakeFetch(responses: Array<{ status?: number; body: string }>): FetchLike & { calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return new Response(next.body, { status: next.status ?? 200 });
  }) as FetchLike & { calls: Call[] };
  fn.calls = calls;
  return fn;
}

const creds = { userId: 'demo-user', subscriptionKey: 'demo-key' };

test('defaults to the sandbox and sends auth headers', async () => {
  const fetch = fakeFetch([{ body: fixture('send-success.xml') }]);
  const client = new MyDataClient({ ...creds, fetch });
  assert.equal(client.baseUrl, 'https://mydataapidev.aade.gr');
  await client.sendInvoices('<InvoicesDoc/>');
  const { url, init } = fetch.calls[0]!;
  assert.equal(url, 'https://mydataapidev.aade.gr/SendInvoices');
  const headers = init.headers as Record<string, string>;
  assert.equal(headers['aade-user-id'], 'demo-user');
  assert.equal(headers['ocp-apim-subscription-key'], 'demo-key');
});

test('sendInvoices returns a result per document, rejections included', async () => {
  const client = new MyDataClient({ ...creds, env: 'prod', fetch: fakeFetch([{ body: fixture('send-success.xml') }]) });
  const [ok, rejected] = await client.sendInvoices('<InvoicesDoc/>');
  assert.equal(ok!.ok, true);
  assert.equal(ok!.invoiceMark, '400001234567890');
  assert.equal(ok!.index, 0);
  assert.equal(rejected!.ok, false);
  assert.equal(rejected!.statusCode, 'ValidationError');
  assert.deepEqual(rejected!.errors[0], { code: '203', message: 'Invoice total net value is not equal to the sum of the net values of the lines' });
});

test('sendInvoice builds the XML from input', async () => {
  const oneResult = fixture('send-success.xml').replace(/<response>\s*<index>2<\/index>[\s\S]*?<\/response>/, '');
  const fetch = fakeFetch([{ body: oneResult }]);
  const client = new MyDataClient({ ...creds, fetch });
  await client.sendInvoice({
    issuer: { vatNumber: '012345670' },
    header: { series: 'A', aa: 1, issueDate: '2026-12-14', invoiceType: InvoiceType.RETAIL_SERVICES },
    paymentMethods: [{ type: 7 }],
    lines: [{ netValue: 10, vatAmount: 2.4, vatCategory: 1, incomeClassification: [{ type: 'E3_561_003', category: 'category1_3' }] }],
  });
  assert.match(String(fetch.calls[0]!.init.body), /<totalGrossValue>12.40<\/totalGrossValue>/);
});

test('cancelInvoice', async () => {
  const fetch = fakeFetch([{ body: fixture('cancel-success.xml') }]);
  const client = new MyDataClient({ ...creds, fetch });
  const r = await client.cancelInvoice('400001234567890');
  assert.equal(r.ok, true);
  assert.equal(r.cancellationMark, '400001234567999');
  assert.match(fetch.calls[0]!.url, /\/CancelInvoice\?mark=400001234567890$/);
  await assert.rejects(client.cancelInvoice('1; DROP'), { code: 'MYDATA_BAD_MARK' });
});

test('requestTransmittedDocs keeps leading zeros and pages through continuationToken', async () => {
  const lastPage = fixture('transmitted-docs.xml').replace(/<continuationToken>[\s\S]*?<\/continuationToken>/, '');
  const fetch = fakeFetch([{ body: fixture('transmitted-docs.xml') }, { body: lastPage }]);
  const client = new MyDataClient({ ...creds, fetch });
  const docs = [];
  for await (const d of client.allTransmittedDocs()) docs.push(d);
  assert.equal(docs.length, 2);
  assert.equal(docs[0]!.issuerVat, '012345670');
  assert.equal(docs[0]!.aa, '007');
  assert.match(fetch.calls[1]!.url, /nextPartitionKey=PK2&nextRowKey=RK2/);
});

test('allTransmittedDocs and allDocs keep the filters on every page', async () => {
  const lastPage = fixture('transmitted-docs.xml').replace(/<continuationToken>[\s\S]*?<\/continuationToken>/, '');
  const fetch = fakeFetch([1, 2, 3].flatMap(() => [{ body: fixture('transmitted-docs.xml') }, { body: lastPage }]));
  const client = new MyDataClient({ ...creds, fetch });
  const query = { dateFrom: '2026-12-01', dateTo: '2026-12-31', counterpartVatNumber: '800123456' };
  const docs = [];
  for await (const d of client.allTransmittedDocs(query)) docs.push(d);
  for await (const d of client.allDocs(query)) docs.push(d);
  for await (const d of client.allTransmittedDocs(400)) docs.push(d); // a bare MARK still works
  assert.equal(docs.length, 6);

  const urls = fetch.calls.map((c) => new URL(c.url));
  assert.deepEqual(urls.map((u) => u.pathname.split('/').pop()),
    ['RequestTransmittedDocs', 'RequestTransmittedDocs', 'RequestDocs', 'RequestDocs', 'RequestTransmittedDocs', 'RequestTransmittedDocs']);
  for (const u of urls.slice(0, 4)) {
    assert.equal(u.searchParams.get('dateFrom'), '01/12/2026');
    assert.equal(u.searchParams.get('dateTo'), '31/12/2026');
  }
  assert.deepEqual(urls.slice(0, 2).map((u) => u.searchParams.get('receiverVatNumber')), ['800123456', '800123456']);
  assert.deepEqual(urls.slice(2, 4).map((u) => u.searchParams.get('counterVatNumber')), ['800123456', '800123456']);
  assert.deepEqual(urls.slice(4).map((u) => u.searchParams.get('mark')), ['400', '400']);
  assert.deepEqual(urls.map((u) => u.searchParams.get('nextRowKey')), [null, 'RK2', null, 'RK2', null, 'RK2']);
});

test('HTTP problems become typed errors', async () => {
  const c401 = new MyDataClient({ ...creds, fetch: fakeFetch([{ status: 401, body: 'nope' }]) });
  await assert.rejects(c401.testConnection(), AuthError);

  const c500 = new MyDataClient({ ...creds, fetch: fakeFetch([{ status: 500, body: 'boom' }]) });
  await assert.rejects(c500.testConnection(), (e: unknown) => e instanceof HttpError && e.status === 500);

  // A fetch that never answers. The ref'd timer keeps the event loop alive:
  // AbortSignal.timeout alone does not.
  const slow: FetchLike = (_url, init) => new Promise((_resolve, reject) => {
    const keepAlive = setTimeout(() => reject(new Error('timeout never fired')), 1_000);
    init.signal?.addEventListener('abort', () => { clearTimeout(keepAlive); reject(init.signal!.reason); });
  });
  const cSlow = new MyDataClient({ ...creds, timeoutMs: 20, fetch: slow });
  await assert.rejects(cSlow.testConnection(), TimeoutError);

  assert.throws(() => new MyDataClient({ userId: '', subscriptionKey: '' }), { code: 'MYDATA_NOT_CONFIGURED' });
});

test('lookupVatNumber parses the company card', async () => {
  const fetch = fakeFetch([{ body: fixture('gsis-success.xml') }]);
  const info = await lookupVatNumber('EL012345670', { username: 'u', password: 'p&<x' }, { fetch });
  assert.equal(info.vatNumber, '012345670');
  assert.equal(info.isActive, true);
  assert.equal(info.legalName, 'ΠΑΡΑΔΕΙΓΜΑ ΜΟΝΟΠΡΟΣΩΠΗ ΙΚΕ');
  assert.equal(info.doyName, 'Ε ΘΕΣΣΑΛΟΝΙΚΗΣ');
  assert.equal(info.postalCode, '54630');
  assert.equal(info.stopDate, null);
  assert.deepEqual(info.activities, [{ code: '62010000', description: 'ΔΡΑΣΤΗΡΙΟΤΗΤΕΣ ΠΡΟΓΡΑΜΜΑΤΙΣΜΟΥ Η/Υ', kind: '1', kindDescription: 'ΚΥΡΙΑ' }]);
  // The password is escaped inside the SOAP envelope.
  assert.match(String(fetch.calls[0]!.init.body), /<ns1:Password>p&amp;&lt;x<\/ns1:Password>/);
});

test('lookupVatNumber tells "not found", "bad credentials" and "bad input" apart', async () => {
  const c = { username: 'u', password: 'p' };
  await assert.rejects(lookupVatNumber('012345670', c, { fetch: fakeFetch([{ body: fixture('gsis-not-found.xml') }]) }), VatNotFoundError);
  await assert.rejects(lookupVatNumber('012345670', c, { fetch: fakeFetch([{ body: fixture('gsis-bad-creds.xml') }]) }), AuthError);
  await assert.rejects(lookupVatNumber('012345678', c, { fetch: fakeFetch([]) }), { code: 'INVALID_VAT_NUMBER' });
});

test('checkVies: invalid vs unavailable', async () => {
  const valid = await checkVies('GR', 'EL012345670', {
    fetch: fakeFetch([{ body: JSON.stringify({ isValid: true, name: 'EXAMPLE IKE', address: '---', userError: 'VALID' }) }]),
  });
  assert.deepEqual([valid.available, valid.valid, valid.countryCode, valid.vatNumber, valid.name, valid.address], [true, true, 'EL', '012345670', 'EXAMPLE IKE', null]);

  const down = await checkVies('DE', '123', {
    fetch: fakeFetch([{ body: JSON.stringify({ isValid: false, userError: 'MS_UNAVAILABLE' }) }]),
  });
  assert.deepEqual([down.available, down.valid, down.reason], [false, false, 'MS_UNAVAILABLE']);

  const broken = await checkVies('DE', '123', { fetch: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(broken.available, false);
});
