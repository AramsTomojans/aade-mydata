// Send one retail receipt to the myDATA SANDBOX.
//   node --env-file=.env examples/send-receipt.ts
import {
  IncomeCategory, IncomeType, InvoiceType, lineFromGross, MyDataClient, PaymentMethod, VatCategory,
} from '../src/index.ts';

const client = new MyDataClient({
  userId: process.env['MYDATA_USER_ID'] ?? '',
  subscriptionKey: process.env['MYDATA_SUBSCRIPTION_KEY'] ?? '',
  env: 'dev',
});

const result = await client.sendInvoice({
  issuer: { vatNumber: process.env['ISSUER_VAT'] ?? '' },
  header: {
    series: 'TEST',
    aa: Date.now() % 1_000_000, // unique per run: the sandbox rejects duplicates too
    issueDate: new Date(),
    invoiceType: InvoiceType.RETAIL_GOODS,
  },
  paymentMethods: [{ type: PaymentMethod.POS }],
  lines: [
    lineFromGross({ gross: 4.5, vatCategory: VatCategory.RATE_24, incomeType: IncomeType.RETAIL, incomeCategory: IncomeCategory.GOODS }),
    lineFromGross({ gross: 2.2, vatCategory: VatCategory.RATE_13, incomeType: IncomeType.RETAIL, incomeCategory: IncomeCategory.GOODS }),
  ],
});

if (result.ok) {
  console.log('MARK', result.invoiceMark, 'QR', result.qrUrl);
} else {
  console.error(result.statusCode, result.errors);
  process.exitCode = 1;
}
