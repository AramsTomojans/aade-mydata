export * from './errors.ts';
export { isValidGreekVatNumber, normalizeGreekVatNumber } from './vatNumber.ts';
export { toCents, fromCents, formatCents, splitGross } from './money.ts';
export type { FetchLike } from './http.ts';

export * from './mydata/codes.ts';
export {
  buildInvoicesDoc,
  invoiceTotals,
  lineFromGross,
  type Address,
  type IncomeClassification,
  type InvoiceInput,
  type InvoiceLine,
  type InvoiceTotals,
  type Party,
  type PaymentDetail,
} from './mydata/invoice.ts';
export { MyDataClient, MYDATA_BASE_URLS, type MyDataClientOptions, type CancelResult, type DocsQuery } from './mydata/client.ts';
export { parseResponseDoc, parseRequestedDoc, type SendResult, type DocsPage, type TransmittedDoc, type CancelledDoc, type ContinuationToken } from './mydata/response.ts';
export { serviceSaleRule, type ServiceSaleRule } from './mydata/crossBorder.ts';

export { lookupVatNumber, parseGsisResponse, buildGsisEnvelope, GSIS_URL, type CompanyInfo, type CompanyActivity, type GsisCredentials, type LookupOptions } from './gsis/lookup.ts';
export { checkVies, viesCountryCode, type ViesResult } from './vies.ts';
