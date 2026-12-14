// Validates generated XML against the official AADE schemas with xmllint.
// The schemas are in test/xsd (see the README there). To try another
// version:  AADE_XSD=/path/to/InvoicesDoc-vX.xsd npm run test:xsd
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildInvoicesDoc, IncomeCategory, IncomeType, InvoiceType, lineFromGross, PaymentMethod, serviceSaleRule,
  type InvoiceInput,
} from '../src/index.ts';

const xsd = process.env['AADE_XSD'] ?? fileURLToPath(new URL('./xsd/InvoicesDoc-v2.0.2.xsd', import.meta.url));
const hasXmllint = spawnSync('xmllint', ['--version']).status === 0;
const skip = hasXmllint ? false : 'xmllint is not installed (macOS has it; on Debian/Ubuntu: apt install libxml2-utils)';

const issuer = { vatNumber: '012345670' };
const retail = (gross: number, vatCategory: number) =>
  lineFromGross({ gross, vatCategory, incomeType: IncomeType.RETAIL, incomeCategory: IncomeCategory.GOODS });

const cases: Record<string, InvoiceInput[]> = {
  'retail receipt, every VAT rate': [{
    issuer,
    header: { series: 'A', aa: 1, issueDate: '2026-12-14', invoiceType: InvoiceType.RETAIL_GOODS },
    paymentMethods: [{ type: PaymentMethod.CASH }],
    lines: [1, 2, 3, 4, 5, 6, 9, 10].map((c) => retail(1.1 * c, c)),
  }],
  'retail services, split payment, escaped comment': [{
    issuer,
    header: { series: '0', aa: '77', issueDate: new Date(), invoiceType: InvoiceType.RETAIL_SERVICES },
    paymentMethods: [{ type: PaymentMethod.CASH, amount: 10 }, { type: PaymentMethod.POS, amount: 14.8 }],
    lines: [lineFromGross({ gross: 24.8, vatCategory: 1, incomeType: IncomeType.RETAIL, incomeCategory: IncomeCategory.SERVICES, lineComments: 'Cut & "wash" <x>' })],
  }],
  'B2B goods, branch, split classification': [{
    issuer: { ...issuer, branch: 2 },
    counterpart: { vatNumber: '800123456' },
    header: { series: 'B', aa: 41, issueDate: '2026-12-14', invoiceType: InvoiceType.SALES },
    paymentMethods: [{ type: PaymentMethod.ON_CREDIT }],
    lines: [
      { netValue: 100, vatAmount: 24, vatCategory: 1, incomeClassification: [
        { type: IncomeType.WHOLESALE, category: IncomeCategory.GOODS, amount: 60 },
        { type: IncomeType.WHOLESALE, category: IncomeCategory.OWN_PRODUCTS, amount: 40 }] },
      { netValue: 50, vatAmount: 6.5, vatCategory: 2, incomeClassification: [{ type: IncomeType.WHOLESALE, category: IncomeCategory.GOODS }] },
    ],
  }],
  'B2B services without payment methods': [{
    issuer,
    counterpart: { vatNumber: '800123456' },
    header: { series: 'S', aa: 9, issueDate: '2026-12-14', invoiceType: InvoiceType.SERVICES },
    lines: [{ netValue: 1000, vatAmount: 240, vatCategory: 1, incomeClassification: [{ type: IncomeType.WHOLESALE, category: IncomeCategory.SERVICES }] }],
  }],
  'credit note with two correlated MARKs': [{
    issuer,
    counterpart: { vatNumber: '800123456' },
    header: { series: 'CN', aa: 3, issueDate: '2026-12-14', invoiceType: InvoiceType.CREDIT_NOTE, correlatedInvoices: ['400001234567890', '400001234567891'] },
    paymentMethods: [{ type: PaymentMethod.POS }],
    lines: [{ netValue: 10, vatAmount: 2.4, vatCategory: 1, incomeClassification: [{ type: IncomeType.WHOLESALE, category: IncomeCategory.SERVICES }] }],
  }],
};
for (const [country, details] of [
  ['DE', { name: 'Beispiel GmbH', address: { street: 'Unter den Linden', number: '5', postalCode: '10117', city: 'Berlin' } }],
  ['US', { name: 'Example Inc.', address: { postalCode: '10001', city: 'New York' } }],
] as const) {
  const rule = serviceSaleRule({ country, viesValid: true });
  cases[`services to ${country}`] = [{
    issuer,
    counterpart: { vatNumber: '123456789', country, ...details },
    header: { series: 'X', aa: 5, issueDate: '2026-12-14', invoiceType: rule.invoiceType },
    paymentMethods: [{ type: PaymentMethod.POS }],
    lines: [{ netValue: 200, vatAmount: 0, vatCategory: rule.vatCategory, vatExemptionCategory: rule.vatExemptionCategory!,
      incomeClassification: [{ type: rule.incomeType, category: rule.incomeCategory }] }],
  }];
}
cases['foreign currency with exchange rate'] = [{
  issuer,
  counterpart: { vatNumber: '800123456' },
  header: { series: 'U', aa: 1, issueDate: '2026-12-14', invoiceType: InvoiceType.SALES, currency: 'USD', exchangeRate: 1.08 },
  lines: [{ netValue: 100, vatAmount: 24, vatCategory: 1, incomeClassification: [{ type: IncomeType.WHOLESALE, category: IncomeCategory.GOODS }] }],
}];
cases['three documents in one request'] = Object.values(cases).slice(0, 3).flat();

function validate(xml: string): { ok: boolean; output: string } {
  const r = spawnSync('xmllint', ['--noout', '--schema', xsd, '-'], { input: xml, encoding: 'utf8' });
  return { ok: r.status === 0, output: r.stderr };
}

for (const [name, invoices] of Object.entries(cases)) {
  test(`XSD: ${name}`, { skip }, () => {
    const { ok, output } = validate(buildInvoicesDoc(invoices));
    assert.ok(ok, output);
  });
}

test('XSD: the check is real (a broken document fails)', { skip }, () => {
  const xml = buildInvoicesDoc(cases['B2B services without payment methods']!).replace('<vatCategory>1</vatCategory>', '<vatCategory>99</vatCategory>');
  assert.equal(validate(xml).ok, false);
});
