import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInvoicesDoc,
  IncomeCategory,
  IncomeType,
  invoiceTotals,
  InvoiceType,
  lineFromGross,
  PaymentMethod,
  serviceSaleRule,
  VatCategory,
  type InvoiceInput,
} from '../src/index.ts';
import { parseXml } from '../src/mydata/response.ts';

const issuer = { vatNumber: '012345670' };

function retailReceipt(grosses: number[]): InvoiceInput {
  return {
    issuer,
    header: { series: 'A', aa: 15, issueDate: '2026-12-14', invoiceType: InvoiceType.RETAIL_GOODS },
    paymentMethods: [{ type: PaymentMethod.CASH }],
    lines: grosses.map((gross) =>
      lineFromGross({ gross, vatCategory: VatCategory.RATE_24, incomeType: IncomeType.RETAIL, incomeCategory: IncomeCategory.GOODS })),
  };
}

test('summary equals the sum of the lines to the cent', () => {
  // Three lines of 0.10 at 24%: rounding each total separately gives a cent off.
  const inv = retailReceipt([0.1, 0.1, 0.1, 9.99, 1.01]);
  const totals = invoiceTotals(inv);
  assert.equal(totals.grossCents, 1130);
  const doc = parseXml(buildInvoicesDoc([inv]))['InvoicesDoc'] as any;
  const s = doc.invoice.invoiceSummary;
  assert.equal(s.totalGrossValue, '11.30');
  const lines = doc.invoice.invoiceDetails as any[];
  const sumNet = lines.reduce((acc, l) => acc + Math.round(Number(l.netValue) * 100), 0);
  assert.equal(sumNet, Math.round(Number(s.totalNetValue) * 100));
  // Single payment defaults to the gross.
  assert.equal(doc.invoice.paymentMethods.paymentMethodDetails.amount, '11.30');
});

test('summary classifications are grouped by type and category', () => {
  const inv: InvoiceInput = {
    issuer,
    counterpart: { vatNumber: '800123456' },
    header: { series: 'B', aa: '1', issueDate: '2026-12-14', invoiceType: InvoiceType.SALES },
    lines: [
      lineFromGross({ gross: 124, vatCategory: 1, incomeType: IncomeType.WHOLESALE, incomeCategory: IncomeCategory.GOODS }),
      lineFromGross({ gross: 62, vatCategory: 1, incomeType: IncomeType.WHOLESALE, incomeCategory: IncomeCategory.GOODS }),
      lineFromGross({ gross: 113, vatCategory: 2, incomeType: IncomeType.WHOLESALE, incomeCategory: IncomeCategory.SERVICES }),
    ],
  };
  const doc = parseXml(buildInvoicesDoc([inv]))['InvoicesDoc'] as any;
  const cls = doc.invoice.invoiceSummary.incomeClassification as any[];
  assert.equal(cls.length, 2);
  assert.deepEqual(cls.map((c) => c.amount), ['150.00', '100.00']);
  // Greek counterpart: no name/address (AADE rejects them).
  assert.equal(doc.invoice.counterpart.name, undefined);
});

test('XML is escaped and values stay strings', () => {
  const inv = retailReceipt([5]);
  inv.header.series = 'A&B<1>';
  inv.lines[0]!.lineComments = 'Coffee "special" & <cake>';
  const xml = buildInvoicesDoc([inv]);
  assert.match(xml, /<series>A&amp;B&lt;1&gt;<\/series>/);
  assert.match(xml, /<lineComments>Coffee &quot;special&quot; &amp; &lt;cake&gt;<\/lineComments>/);
  assert.match(xml, /<vatNumber>012345670<\/vatNumber>/);
});

test('Date issueDate uses the local calendar day', () => {
  const inv = retailReceipt([5]);
  inv.header.issueDate = new Date(2026, 0, 1, 0, 30);
  assert.match(buildInvoicesDoc([inv]), /<issueDate>2026-01-01<\/issueDate>/);
});

test('credit note 5.1 needs and carries correlatedInvoices after currency', () => {
  const base: InvoiceInput = {
    issuer,
    counterpart: { vatNumber: '800123456' },
    header: { series: 'CN', aa: 1, issueDate: '2026-12-14', invoiceType: InvoiceType.CREDIT_NOTE },
    lines: [lineFromGross({ gross: 12.4, vatCategory: 1, incomeType: IncomeType.WHOLESALE, incomeCategory: IncomeCategory.SERVICES })],
  };
  assert.throws(() => buildInvoicesDoc([base]), { code: 'CORRELATED_REQUIRED' });
  base.header.correlatedInvoices = ['400001234567890'];
  assert.match(buildInvoicesDoc([base]), /<currency>EUR<\/currency>\n\s*<correlatedInvoices>400001234567890<\/correlatedInvoices>/);
});

test('input problems are caught before sending', () => {
  const noPayment = retailReceipt([5]);
  delete noPayment.paymentMethods;
  assert.throws(() => buildInvoicesDoc([noPayment]), { code: 'PAYMENT_REQUIRED' });

  const wrongPayment = retailReceipt([5]);
  wrongPayment.paymentMethods = [{ type: 3, amount: 4.99 }];
  assert.throws(() => buildInvoicesDoc([wrongPayment]), { code: 'PAYMENT_MISMATCH' });

  const zeroVat = retailReceipt([5]);
  zeroVat.lines = [{ netValue: 5, vatAmount: 0, vatCategory: 7, incomeClassification: [{ type: 'E3_561_003', category: 'category1_1' }] }];
  assert.throws(() => buildInvoicesDoc([zeroVat]), { code: 'EXEMPTION_REQUIRED' });

  const badCls = retailReceipt([5]);
  badCls.lines[0]!.incomeClassification[0]!.amount = 1;
  assert.throws(() => buildInvoicesDoc([badCls]), { code: 'CLASSIFICATION_MISMATCH' });

  assert.throws(() => buildInvoicesDoc([]), { code: 'NO_INVOICES' });
  const second = retailReceipt([5]);
  second.header.aa = '';
  assert.throws(() => buildInvoicesDoc([retailReceipt([1]), second]), /invoices\[1\]/);
});

test('foreign counterpart: name and address are required and sent', () => {
  const rule = serviceSaleRule({ country: 'DE', viesValid: true });
  const inv: InvoiceInput = {
    issuer,
    counterpart: { vatNumber: '123456789', country: 'DE' },
    header: { series: 'A', aa: 2, issueDate: '2026-12-14', invoiceType: rule.invoiceType },
    paymentMethods: [{ type: PaymentMethod.POS }],
    lines: [{
      netValue: 100, vatAmount: 0, vatCategory: rule.vatCategory, vatExemptionCategory: rule.vatExemptionCategory!,
      incomeClassification: [{ type: rule.incomeType, category: rule.incomeCategory }],
    }],
  };
  assert.throws(() => buildInvoicesDoc([inv]), { code: 'FOREIGN_PARTY_DETAILS' });
  inv.counterpart = { ...inv.counterpart!, name: 'Beispiel GmbH', address: { postalCode: '10115', city: 'Berlin' } };
  const doc = parseXml(buildInvoicesDoc([inv]))['InvoicesDoc'] as any;
  assert.equal(doc.invoice.counterpart.name, 'Beispiel GmbH');
  assert.equal(doc.invoice.invoiceHeader.invoiceType, '2.2');
  assert.equal(doc.invoice.invoiceDetails.vatExemptionCategory, '4');
});

test('serviceSaleRule never grants 0% without VIES confirmation', () => {
  assert.equal(serviceSaleRule({ country: 'GR' }).invoiceType, '2.1');
  assert.equal(serviceSaleRule({ country: 'FR', viesValid: null }).vatRate, 24);
  assert.equal(serviceSaleRule({ country: 'FR', viesValid: false }).invoiceType, '2.1');
  assert.equal(serviceSaleRule({ country: 'FR', viesValid: true }).vatRate, 0);
  assert.equal(serviceSaleRule({ country: 'US' }).invoiceType, '2.3');
});

test('island VAT categories 9 (3%) and 10 (4%)', () => {
  const l9 = lineFromGross({ gross: 10.3, vatCategory: VatCategory.RATE_3, incomeType: IncomeType.RETAIL, incomeCategory: IncomeCategory.GOODS });
  assert.deepEqual([l9.netValue, l9.vatAmount], [10, 0.3]);
  const l10 = lineFromGross({ gross: 10.4, vatCategory: VatCategory.RATE_4_ISLANDS, incomeType: IncomeType.RETAIL, incomeCategory: IncomeCategory.GOODS });
  assert.deepEqual([l10.netValue, l10.vatAmount], [10, 0.4]);
  assert.throws(() => lineFromGross({ gross: 1, vatCategory: 11, incomeType: 'E3_561_003', incomeCategory: 'category1_1' }), { code: 'UNKNOWN_VAT_CATEGORY' });
});

test('Greek VAT numbers are normalized and their check digit is verified', () => {
  const build = (counterpart: InvoiceInput['counterpart'], from = issuer) =>
    buildInvoicesDoc([{ ...retailReceipt([10]), issuer: from, counterpart: counterpart! }]);

  assert.match(build({ vatNumber: 'EL 800 123 456' }), /<counterpart>\s*<vatNumber>800123456<\/vatNumber>/);
  assert.match(build({ vatNumber: '800123456' }, { vatNumber: 'EL012345670' }), /<issuer>\s*<vatNumber>012345670<\/vatNumber>/);
  assert.match(build({ vatNumber: '000000000' }), /<vatNumber>000000000<\/vatNumber>/);

  assert.throws(() => build({ vatNumber: '800123457' }), { code: 'INVALID_VAT_NUMBER' });
  assert.throws(() => build({ vatNumber: '80012345' }), { code: 'INVALID_VAT_NUMBER' });
  assert.throws(() => build({ vatNumber: '800123456' }, { vatNumber: '012345671' }), { code: 'INVALID_VAT_NUMBER' });
  assert.throws(() => build({ vatNumber: '800123456' }, { vatNumber: '000000000' }), { code: 'INVALID_VAT_NUMBER' });
});

test('country "EL" means Greece; foreign VAT numbers are left alone', () => {
  const build = (counterpart: InvoiceInput['counterpart']) => buildInvoicesDoc([{ ...retailReceipt([10]), counterpart: counterpart! }]);
  const greek = build({ vatNumber: 'EL800123456', country: 'EL' });
  assert.match(greek, /<vatNumber>800123456<\/vatNumber>\s*<country>GR<\/country>/);
  const german = build({ vatNumber: 'DE123456789', country: 'DE', name: 'Muster GmbH', address: { postalCode: '10115', city: 'Berlin' } });
  assert.match(german, /<vatNumber>DE123456789<\/vatNumber>\s*<country>DE<\/country>/);
});
