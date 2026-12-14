import { ConfigError } from '../errors.ts';
import { EU_COUNTRIES, IncomeCategory, IncomeType, InvoiceType, VatCategory } from './codes.ts';

export interface ServiceSaleRule {
  invoiceType: string;
  vatCategory: number;
  vatExemptionCategory: number | null;
  incomeType: string;
  incomeCategory: string;
  /** Whether the counterpart block must carry name and address. */
  counterpartNeedsDetails: boolean;
  /** VAT rate to charge, in percent. */
  vatRate: number;
}

/**
 * Document shape for a Greek business SELLING SERVICES TO BUSINESSES (B2B), by
 * buyer country. Not for sales to consumers: B2C services to other EU countries
 * follow the OSS rules (VAT of the buyer's country above the €10,000 threshold).
 *
 * - Greece: 2.1 at the standard rate.
 * - EU buyer with a VIES-confirmed VAT number: 2.2, 0%, reverse charge
 *   (exemption category 4 — place of supply, art. 14).
 * - EU buyer without confirmation: charged like a domestic sale. Never grant
 *   0% on an unconfirmed number; that VAT becomes your debt.
 * - Outside the EU: 2.3, 0%, exemption category 4.
 *
 * Decide this BEFORE taking payment, so the amount charged and the invoice agree.
 */
// Rate → category for taxable sales. 4% is the island rate of category 6.
const CATEGORY_BY_RATE: Readonly<Record<number, number>> = { 24: 1, 13: 2, 6: 3, 17: 4, 9: 5, 4: 6, 3: 9 };

export function serviceSaleRule(input: { country: string; viesValid?: boolean | null; standardRate?: number }): ServiceSaleRule {
  let cc = String(input.country || 'GR').trim().toUpperCase();
  if (cc === 'EL') cc = 'GR'; // the VIES code for Greece
  const standardRate = input.standardRate ?? 24;
  const vatCategory = CATEGORY_BY_RATE[standardRate];
  if (vatCategory === undefined) {
    throw new ConfigError('UNKNOWN_VAT_RATE', `No myDATA VAT category for ${standardRate}%`);
  }
  const domesticShape = {
    invoiceType: InvoiceType.SERVICES,
    vatCategory,
    vatExemptionCategory: null,
    incomeType: IncomeType.WHOLESALE,
    incomeCategory: IncomeCategory.SERVICES,
    vatRate: standardRate,
  };
  if (cc === 'GR') return { ...domesticShape, counterpartNeedsDetails: false };
  if (EU_COUNTRIES.has(cc)) {
    if (input.viesValid !== true) return { ...domesticShape, counterpartNeedsDetails: true };
    return {
      invoiceType: InvoiceType.SERVICES_EU,
      vatCategory: VatCategory.EXEMPT,
      vatExemptionCategory: 4,
      incomeType: IncomeType.EU,
      incomeCategory: IncomeCategory.SERVICES,
      counterpartNeedsDetails: true,
      vatRate: 0,
    };
  }
  return {
    invoiceType: InvoiceType.SERVICES_THIRD_COUNTRY,
    vatCategory: VatCategory.EXEMPT,
    vatExemptionCategory: 4,
    incomeType: IncomeType.THIRD_COUNTRY,
    incomeCategory: IncomeCategory.SERVICES,
    counterpartNeedsDetails: true,
    vatRate: 0,
  };
}
