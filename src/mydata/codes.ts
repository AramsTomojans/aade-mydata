/**
 * The myDATA code lists used most often by a business that sells goods or
 * services. Values follow the AADE technical specification (appendix 8).
 * Unlisted codes are still accepted as plain strings/numbers by the builder.
 */

/** Document types (appendix 8.1). */
export const InvoiceType = {
  /** Τιμολόγιο Πώλησης — sale of goods to a business */
  SALES: '1.1',
  /** Intra-community supply of goods */
  SALES_EU: '1.2',
  /** Supply of goods to a third country */
  SALES_THIRD_COUNTRY: '1.3',
  /** Τιμολόγιο Παροχής Υπηρεσιών — services to a business */
  SERVICES: '2.1',
  /** Intra-community supply of services */
  SERVICES_EU: '2.2',
  /** Services to a third country */
  SERVICES_THIRD_COUNTRY: '2.3',
  /** Credit note that points at the original MARK (correlatedInvoices) */
  CREDIT_NOTE: '5.1',
  /** Credit note without a correlated document */
  CREDIT_NOTE_UNCORRELATED: '5.2',
  /** ΑΛΠ — retail receipt for goods */
  RETAIL_GOODS: '11.1',
  /** ΑΠΥ — retail receipt for services */
  RETAIL_SERVICES: '11.2',
  /** Simplified invoice */
  SIMPLIFIED: '11.3',
  /** Retail credit note */
  RETAIL_CREDIT_NOTE: '11.4',
} as const;
export type InvoiceTypeCode = (typeof InvoiceType)[keyof typeof InvoiceType] | (string & {});

/** VAT categories (appendix 8.2) with the rate each one means. */
export const VatCategory = {
  RATE_24: 1,
  RATE_13: 2,
  RATE_6: 3,
  RATE_17: 4,
  RATE_9: 5,
  RATE_4: 6,
  /** 0% — needs a vatExemptionCategory on the line */
  EXEMPT: 7,
  /** Entries without VAT (e.g. payroll, depreciation) */
  NO_VAT: 8,
  /** 3% (art. 31 of law 5057/2023, islands) */
  RATE_3: 9,
  /** 4% (art. 31 of law 5057/2023, islands) */
  RATE_4_ISLANDS: 10,
} as const;
export type VatCategoryCode = (typeof VatCategory)[keyof typeof VatCategory] | (number & {});

export const VAT_RATE_BY_CATEGORY: Readonly<Record<number, number>> = {
  1: 24, 2: 13, 3: 6, 4: 17, 5: 9, 6: 4, 7: 0, 8: 0, 9: 3, 10: 4,
};

/** Payment methods (appendix 8.12). */
export const PaymentMethod = {
  /** Domestic business payment account (bank transfer in Greece) */
  DOMESTIC_BANK_ACCOUNT: 1,
  /** Foreign business payment account */
  FOREIGN_BANK_ACCOUNT: 2,
  CASH: 3,
  CHEQUE: 4,
  ON_CREDIT: 5,
  WEB_BANKING: 6,
  /** POS / e-POS — card payments, including online acquirers like Stripe */
  POS: 7,
  /** IRIS instant payments */
  IRIS: 8,
} as const;
export type PaymentMethodCode = (typeof PaymentMethod)[keyof typeof PaymentMethod] | (number & {});

/** Common income classification types (E3 codes). */
export const IncomeType = {
  /** Wholesale of goods and services to businesses */
  WHOLESALE: 'E3_561_001',
  /** Retail sales */
  RETAIL: 'E3_561_003',
  /** Intra-community sales */
  EU: 'E3_561_005',
  /** Sales to third countries */
  THIRD_COUNTRY: 'E3_561_006',
} as const;
export type IncomeTypeCode = (typeof IncomeType)[keyof typeof IncomeType] | (string & {});

/** Common income classification categories. */
export const IncomeCategory = {
  /** Sale of goods */
  GOODS: 'category1_1',
  /** Sale of own products */
  OWN_PRODUCTS: 'category1_2',
  /** Provision of services */
  SERVICES: 'category1_3',
} as const;
export type IncomeCategoryCode = (typeof IncomeCategory)[keyof typeof IncomeCategory] | (string & {});

/** Retail document types: myDATA requires paymentMethods on these (error 204 otherwise). */
export const RETAIL_TYPES: ReadonlySet<string> = new Set(['11.1', '11.2', '11.3', '11.4', '11.5']);

export const EU_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU',
  'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
]);
