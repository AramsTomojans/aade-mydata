# aade-mydata

A Node.js client for the Greek **AADE myDATA** e-invoicing API, plus **company lookup by Greek VAT number (ΑΦΜ)** via GSIS and **EU VAT number checks** (VIES).

It grew out of the invoicing code of three products that issue real documents to myDATA: a retail POS, an ERP and a SaaS billing module. The lessons from production are kept here as checks and tests.

- **No cent errors.** All arithmetic is in integer cents. Line net + VAT always equals the line gross, and the summary always equals the sum of the lines. myDATA rejects documents over these with errors 203 and 207–209.
- **Mistakes caught before sending.** For example: a retail receipt without payment methods (error 204), 0% VAT without an exemption category, a 5.1 credit note without the MARK it corrects, a Greek VAT number with a wrong check digit, negative amounts, classifications that don't add up. Each one throws `InvoiceInputError` with a clear `code`, before anything is sent.
- **Rejections are data, not exceptions.** myDATA answers HTTP 200 when it rejects a document. You get a result per document with `ok`, `statusCode` and `errors`.
- **Timeouts are handled honestly.** If a send is cut off, the error says the outcome is unknown (`outcomeUnknown`), and the query filters let you find out what AADE registered.
- **Strings stay strings.** A VAT number like `012345670` is not turned into the number `12345670`.
- **Dates are Greek dates.** A receipt issued at 00:30 in Athens gets that day's date, even on a server that runs in UTC.
- **Sandbox by default.** A client without `env: 'prod'` cannot issue a real document.
- **Company autofill from a VAT number.** Legal name, tax office (ΔΟΥ), address and activity codes (ΚΑΔ). "Unknown VAT number", "wrong credentials" and "service down" are different errors.
- TypeScript types. One dependency (`fast-xml-parser`). Uses the built-in `fetch`, which you can replace.

**How it is checked:** unit tests without network. Generated XML validated against AADE's official XSD (v2.0.2). The read side (documents, query filters, GSIS lookup) tested against production myDATA and GSIS.

## Install

```bash
npm install aade-mydata
```

Node.js 22 or newer. The package is ESM. On Node 22.12+ it also works with `require()`.

## Credentials: what you need and where to put it

You need up to three sets of credentials. Each one is separate.

| What for | What you get | Where |
|---|---|---|
| myDATA **sandbox** (for development) | user ID + subscription key | Register at https://mydata-dev-register.azurewebsites.net. Anyone can register, and the keys arrive by email. |
| myDATA **production** | user ID + subscription key | Log in to the myDATA portal with your business's TAXISnet login (https://www1.aade.gr/saadeapps2/bookkeeper-web) and choose "Εγγραφή στο myDATA REST API". |
| VAT number lookup (GSIS) | special username + password | 1) Create "special access codes" (Ειδικοί Κωδικοί Πρόσβασης): https://www.aade.gr/eidikoi-kodikoi-prosbasis-aade. 2) Sign up those codes for the service "Αναζήτηση Βασικών Στοιχείων Μητρώου Επιχειρήσεων" (RgWsPublic2). These are **not** your normal TAXISnet login and **not** the myDATA key. |

VIES needs no credentials.

Sandbox keys do not work in production, and production keys do not work in the sandbox.

Keep them in environment variables, never in code. `.env.example` lists the names used in the examples:

```bash
MYDATA_USER_ID=...           # myDATA user ID (aade-user-id)
MYDATA_SUBSCRIPTION_KEY=...  # myDATA subscription key (ocp-apim-subscription-key)
MYDATA_ENV=dev               # dev = sandbox, prod = real documents
ISSUER_VAT=...               # your own Greek VAT number (ΑΦΜ), the issuer
GSIS_USERNAME=...            # special access codes for the VAT number lookup
GSIS_PASSWORD=...
```

```ts
import { MyDataClient } from 'aade-mydata';

const mydata = new MyDataClient({
  userId: process.env.MYDATA_USER_ID!,
  subscriptionKey: process.env.MYDATA_SUBSCRIPTION_KEY!,
  env: process.env.MYDATA_ENV === 'prod' ? 'prod' : 'dev',
});

await mydata.testConnection(); // true, or throws AuthError for wrong keys
```

## Send a retail receipt

```ts
import { InvoiceType, PaymentMethod, VatCategory, IncomeType, IncomeCategory, lineFromGross } from 'aade-mydata';

const result = await mydata.sendInvoice({
  issuer: { vatNumber: process.env.ISSUER_VAT! },
  header: { series: 'A', aa: 152, issueDate: new Date(), invoiceType: InvoiceType.RETAIL_GOODS },
  paymentMethods: [{ type: PaymentMethod.POS }],
  lines: [
    // From a price with VAT included, the way a till thinks: 24.80 → 20.00 + 4.80
    lineFromGross({ gross: 24.8, vatCategory: VatCategory.RATE_24, incomeType: IncomeType.RETAIL, incomeCategory: IncomeCategory.GOODS }),
  ],
});

if (result.ok) {
  // Store both: the MARK identifies the document from now on, the QR URL goes on the receipt.
  console.log(result.invoiceMark, result.qrUrl);
} else {
  console.error(result.statusCode, result.errors); // e.g. ValidationError [{ code: '203', message: '…' }]
}
```

`sendInvoices([a, b, c])` sends several documents in one request and returns one result per document, in the same order. You can also pass XML you built yourself as a string.

## B2B invoice to a Greek business

```ts
await mydata.sendInvoice({
  issuer: { vatNumber: process.env.ISSUER_VAT! },
  counterpart: { vatNumber: '800123456' }, // Greek counterpart: AADE fills in name and address itself
  header: { series: 'B', aa: 41, issueDate: '2026-12-14', invoiceType: InvoiceType.SERVICES },
  paymentMethods: [{ type: PaymentMethod.DOMESTIC_BANK_ACCOUNT }],
  lines: [{
    netValue: 1000, vatAmount: 240, vatCategory: VatCategory.RATE_24,
    incomeClassification: [{ type: IncomeType.WHOLESALE, category: IncomeCategory.SERVICES }],
  }],
});
```

Other currencies need `header.currency` and `header.exchangeRate` (units of that currency per 1 EUR).

## Credit note and cancellation

A credit note uses **positive** amounts. The document type (5.1) is what makes it a credit. A 5.1 must name the MARK it corrects:

```ts
await mydata.sendInvoice({
  issuer: { vatNumber: process.env.ISSUER_VAT! },
  counterpart: { vatNumber: '800123456' },
  header: {
    series: 'CN', aa: 3, issueDate: new Date(), invoiceType: InvoiceType.CREDIT_NOTE,
    correlatedInvoices: ['400001234567890'],
  },
  paymentMethods: [{ type: PaymentMethod.DOMESTIC_BANK_ACCOUNT }],
  lines: [{
    netValue: 100, vatAmount: 24, vatCategory: VatCategory.RATE_24,
    incomeClassification: [{ type: IncomeType.WHOLESALE, category: IncomeCategory.SERVICES }],
  }],
});
```

To cancel a document outright, with no replacement:

```ts
const r = await mydata.cancelInvoice('400001234567890');
if (r.ok) console.log(r.cancellationMark);
```

> myDATA does **not** refuse a second cancellation of the same MARK. It issues another `cancellationMark`. Store the result and guard against repeats on your side.

## Read back what was sent

```ts
const page = await mydata.requestTransmittedDocs({ dateFrom: '2026-12-01', dateTo: '2026-12-31' });
page.docs;              // documents: mark, uid, series, aa, issueDate, invoiceType, totals…
page.cancellations;     // { invoiceMark, cancellationMark, cancellationDate }
page.continuationToken; // non-null when there is another page

// or walk every page, with the same filters:
for await (const doc of mydata.allTransmittedDocs({ dateFrom: '2026-12-01' })) console.log(doc.mark, doc.series, doc.aa);
```

Filters: `mark` (MARKs above it), `maxMark`, `dateFrom` / `dateTo` (`"YYYY-MM-DD"` or a `Date`), `counterpartVatNumber`, `invoiceType`. `requestDocs()` takes the same filters and returns documents other businesses issued to you; `allDocs()` walks every page of them.

"Transmitted" means everything **you** sent to myDATA. That includes documents you reported as the recipient (types 13.x, 14.x, 16.x), where the issuer is another business or empty. Filter by `issuerVat` if you only want your own sales. Amounts are returned as strings, exactly as AADE sends them: sometimes `"50"`, sometimes `"50.40"`.

## When a send times out

A timeout or a dropped connection on `sendInvoices` / `cancelInvoice` throws an error with `outcomeUnknown: true`. AADE may have registered the document anyway. Don't guess:

```ts
try {
  await mydata.sendInvoice(invoice);
} catch (err) {
  if (err instanceof AadeError && err.outcomeUnknown) {
    // Look for it before trying again
    const { header, issuer } = invoice;
    const { docs } = await mydata.requestTransmittedDocs({ dateFrom: header.issueDate, dateTo: header.issueDate });
    const sent = docs.find((d) => d.issuerVat === issuer.vatNumber && d.series === header.series && d.aa === String(header.aa));
    // found → store sent.mark; not found → send again with the SAME series and aa
  }
}
```

Never retry under a new number. Reserve the series and `aa` with your order before the first attempt, and reuse them on every retry. Otherwise you get gaps in the series, or duplicates when the first attempt did reach AADE.

## Selling services abroad (B2B)

`serviceSaleRule` picks the document type, VAT category, exemption and income classification for a Greek business selling **services to businesses**:

| Buyer | Document | VAT |
|---|---|---|
| Greece | 2.1 | standard rate |
| EU, VAT number confirmed by VIES | 2.2 | 0%, reverse charge (exemption 4) |
| EU, not confirmed | 2.1 | standard rate. Never 0% on an unconfirmed number. |
| Outside the EU | 2.3 | 0% (exemption 4) |

```ts
import { checkVies, serviceSaleRule } from 'aade-mydata';

const vies = await checkVies('DE', 'DE123456789');
const rule = serviceSaleRule({ country: 'DE', viesValid: vies.valid });
// Decide BEFORE taking payment, so the amount charged and the invoice agree.
// rule.vatRate, rule.invoiceType, rule.vatCategory, rule.vatExemptionCategory, …
```

Sales to **consumers** in other EU countries follow the OSS rules instead (the buyer's country VAT above the €10,000 threshold). `serviceSaleRule` does not cover them.

`checkVies` never throws. `available: false` means "could not check" (`reason` says why: `MS_UNAVAILABLE`, `TIMEOUT`, …), which is different from "invalid". Member-state registries go down often. Default timeout is 8 s.

## Fill a form from a VAT number

```ts
import { lookupVatNumber, VatNotFoundError, AuthError } from 'aade-mydata';

const company = await lookupVatNumber('EL 012 345 670', {
  username: process.env.GSIS_USERNAME!,
  password: process.env.GSIS_PASSWORD!,
});
// {
//   vatNumber: '012345670', isActive: true,
//   legalName: '…', commercialTitle: '…', legalStatus: '…',
//   doyCode: '…', doyName: '…',
//   street: '…', streetNumber: '…', postalCode: '…', city: '…',
//   activities: [{ code: '…', description: '…', kind: '1', kindDescription: 'ΚΥΡΙΑ' }],
//   …
// }
```

The input is normalized (`EL` / `GR` prefixes and spaces are removed), and the check digit is verified before any call. `isValidGreekVatNumber()` is exported for form validation.

## Errors

| Class | When |
|---|---|
| `InvoiceInputError` | The document would be rejected. Raised before anything is sent. `code` says why. |
| `ConfigError` | The library is used wrongly, e.g. missing credentials or an impossible query date. |
| `AuthError` | myDATA answered 401/403, or GSIS refused the credentials. |
| `TimeoutError` | No answer within `timeoutMs` (default 20 s for myDATA, 15 s for GSIS). |
| `HttpError` | Any other non-2xx answer. Has `status`, and `body` (the first 500 characters). `code` looks like `MYDATA_HTTP_500`. |
| `BadResponseError` | A 2xx answer that is not the expected XML. |
| `VatNotFoundError` | GSIS does not know the VAT number. |

All of them extend `AadeError`, with a stable `code` and `outcomeUnknown` (see above). Error messages never contain your credentials.

## Production notes

- **Cancel or credit right after issuing.** AADE indexes a new document asynchronously. For a few seconds a cancellation can answer "not found" (301). Retry it later instead of reporting a failure.
- **Greek counterparts.** Don't send name or address for a Greek counterpart: AADE fills them in from its registry. Foreign counterparts need both, and the builder checks this.
- **Test numbers.** The VAT numbers in this README and in the tests (`012345670`, `800123456`) have a valid check digit, but are not registered to anyone (checked in GSIS on 14.12.2026).

## Not covered (yet)

Expense classifications (`SendExpensesClassification`), income classification after issuing (`SendIncomeClassification`), withheld amounts, fees and stamp duty, delivery notes, and the provider (Πάροχος) channel. Pull requests are welcome.

## Development

```bash
npm install
npm test           # unit tests, no network (needs Node 22.18+, which runs TypeScript directly)
npm run lint
npm run typecheck
npm run build      # → dist/
```

To validate generated XML against AADE's official schema (a copy of v2.0.2 is in `test/xsd`):

```bash
npm run test:xsd   # needs xmllint: built into macOS; apt install libxml2-utils on Debian/Ubuntu
```

To try the sandbox, copy `.env.example` to `.env`, fill it in, then run:

```bash
node --env-file=.env examples/send-receipt.ts
node --env-file=.env examples/lookup-vat-number.ts <VAT number>
```

## License

MIT
