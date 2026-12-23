import { InvoiceInputError } from '../errors.ts';
import { formatCents, splitGross, toCents } from '../money.ts';
import {
  type IncomeCategoryCode,
  type IncomeTypeCode,
  type InvoiceTypeCode,
  type PaymentMethodCode,
  type VatCategoryCode,
  RETAIL_TYPES,
  VAT_RATE_BY_CATEGORY,
} from './codes.ts';
import { el, leaf, type Node } from './xml.ts';
import { athensDate, isCalendarDate } from '../date.ts';
import { isValidGreekVatNumber, normalizeGreekVatNumber } from '../vatNumber.ts';

export const INVOICE_NS = 'http://www.aade.gr/myDATA/invoice/v1.0';
// The misspelling "Classificaton" is AADE's own and is part of the namespace.
export const INCOME_CLS_NS = 'https://www.aade.gr/myDATA/incomeClassificaton/v1.0';

export interface Address {
  street?: string;
  number?: string;
  postalCode: string;
  city: string;
}

export interface Party {
  /** Greek numbers may carry the EL/GR prefix or spaces: both are removed, and the check digit is verified. */
  vatNumber: string;
  /** ISO 3166-1 alpha-2. Default "GR". "EL", the VIES code for Greece, is accepted too. */
  country?: string;
  /** Αρ. Εγκατάστασης. 0 is the head office. Default 0. */
  branch?: number;
  /** Sent only for non-Greek parties: AADE fills Greek ones from its registry and rejects the fields. */
  name?: string;
  address?: Address;
}

export interface IncomeClassification {
  type: IncomeTypeCode;
  category: IncomeCategoryCode;
  /** Defaults to the line's net value. */
  amount?: number;
}

export interface InvoiceLine {
  netValue: number;
  vatCategory: VatCategoryCode;
  vatAmount: number;
  /** Required when vatCategory is 7 (0%). */
  vatExemptionCategory?: number;
  lineComments?: string;
  incomeClassification: IncomeClassification[];
}

export interface PaymentDetail {
  type: PaymentMethodCode;
  /** Defaults to the document's gross value when there is a single payment. */
  amount?: number;
}

export interface InvoiceInput {
  issuer: Party;
  counterpart?: Party;
  header: {
    series: string;
    aa: string | number;
    /**
     * "YYYY-MM-DD", or a Date. A Date is converted to the calendar day in
     * Greece, whatever the server's time zone: 00:30 in Athens is that day.
     */
    issueDate: Date | string;
    invoiceType: InvoiceTypeCode;
    /** ISO 4217. Default "EUR". Any other currency needs exchangeRate. */
    currency?: string;
    /** Units of `currency` per 1 EUR. Required when currency is not EUR. */
    exchangeRate?: number;
    /** MARKs this document corrects. Required for credit notes 5.1. */
    correlatedInvoices?: string[];
  };
  paymentMethods?: PaymentDetail[];
  lines: InvoiceLine[];
}

export interface InvoiceTotals {
  netCents: number;
  vatCents: number;
  grossCents: number;
}

/**
 * A line from a VAT-inclusive amount — the way shops and checkouts think.
 * Net and VAT are derived so they add up to the gross to the cent.
 */
export function lineFromGross(input: {
  gross: number;
  vatCategory: VatCategoryCode;
  incomeType: IncomeTypeCode;
  incomeCategory: IncomeCategoryCode;
  vatExemptionCategory?: number;
  lineComments?: string;
}): InvoiceLine {
  const rate = VAT_RATE_BY_CATEGORY[Number(input.vatCategory)];
  if (rate === undefined) {
    throw new InvoiceInputError('UNKNOWN_VAT_CATEGORY', `No known rate for VAT category ${input.vatCategory}`);
  }
  const { netCents, vatCents } = splitGross(toCents(input.gross), rate);
  const line: InvoiceLine = {
    netValue: netCents / 100,
    vatCategory: input.vatCategory,
    vatAmount: vatCents / 100,
    incomeClassification: [{ type: input.incomeType, category: input.incomeCategory }],
  };
  if (input.vatExemptionCategory !== undefined) line.vatExemptionCategory = input.vatExemptionCategory;
  if (input.lineComments !== undefined) line.lineComments = input.lineComments;
  return line;
}

/** Totals exactly as they will appear in invoiceSummary. */
export function invoiceTotals(invoice: InvoiceInput): InvoiceTotals {
  let netCents = 0;
  let vatCents = 0;
  for (const line of invoice.lines) {
    netCents += toCents(line.netValue);
    vatCents += toCents(line.vatAmount);
  }
  return { netCents, vatCents, grossCents: netCents + vatCents };
}

/**
 * Build an InvoicesDoc for POST /SendInvoices. One request may carry several
 * documents; the response lists a result per document in the same order.
 *
 * Throws InvoiceInputError for problems myDATA would reject anyway, so they
 * are caught before the network round trip.
 */
export function buildInvoicesDoc(invoices: InvoiceInput[]): string {
  if (invoices.length === 0) throw new InvoiceInputError('NO_INVOICES', 'Nothing to send');
  const body = invoices.map((inv, i) => invoiceXml(inv, i));
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<InvoicesDoc xmlns="${INVOICE_NS}" xmlns:icls="${INCOME_CLS_NS}">\n` +
    body.map((b) => b.split('\n').map((l) => `  ${l}`).join('\n')).join('\n') +
    '\n</InvoicesDoc>\n'
  );
}

function invoiceXml(inv: InvoiceInput, index: number): string {
  const where = `invoices[${index}]`;
  const fail = (code: string, message: string): never => {
    throw new InvoiceInputError(code, `${where}: ${message}`);
  };

  const { header } = inv;
  if (!String(header.series ?? '').trim()) fail('SERIES_REQUIRED', 'header.series is empty (use "0" for documents without a series)');
  if (!String(header.aa ?? '').trim()) fail('AA_REQUIRED', 'header.aa is empty');
  if (!inv.lines?.length) fail('NO_LINES', 'a document needs at least one line');
  const currency = (header.currency ?? 'EUR').toUpperCase();
  if (currency !== 'EUR' && !(typeof header.exchangeRate === 'number' && header.exchangeRate > 0)) {
    fail('EXCHANGE_RATE_REQUIRED', `currency ${currency} needs header.exchangeRate`);
  }
  if (header.invoiceType === '5.1' && !header.correlatedInvoices?.length) {
    fail('CORRELATED_REQUIRED', 'a 5.1 credit note must list the MARK it corrects in header.correlatedInvoices');
  }

  const lines = inv.lines.map((line, i) => {
    const netCents = toCents(line.netValue);
    const vatCents = toCents(line.vatAmount);
    if (netCents < 0 || vatCents < 0) {
      fail('NEGATIVE_AMOUNT', `lines[${i}] has a negative amount: myDATA accepts only amounts >= 0, credit notes included (the document type carries the sign)`);
    }
    if (Number(line.vatCategory) === 7 && line.vatExemptionCategory === undefined) {
      fail('EXEMPTION_REQUIRED', `lines[${i}] has VAT category 7 (0%) but no vatExemptionCategory`);
    }
    if (!line.incomeClassification?.length) {
      fail('CLASSIFICATION_REQUIRED', `lines[${i}] has no incomeClassification`);
    }
    const cls = line.incomeClassification.map((c) => ({
      type: String(c.type),
      category: String(c.category),
      cents: c.amount === undefined ? netCents : toCents(c.amount),
    }));
    const clsSum = cls.reduce((s, c) => s + c.cents, 0);
    if (clsSum !== netCents) {
      fail('CLASSIFICATION_MISMATCH', `lines[${i}] classifications add up to ${formatCents(clsSum)}, net value is ${formatCents(netCents)}`);
    }
    return { line, netCents, vatCents, cls, lineNumber: i + 1 };
  });

  const netCents = lines.reduce((s, l) => s + l.netCents, 0);
  const vatCents = lines.reduce((s, l) => s + l.vatCents, 0);
  const grossCents = netCents + vatCents;

  // Summary classifications: one entry per (type, category), amounts summed.
  const clsTotals = new Map<string, { type: string; category: string; cents: number }>();
  for (const l of lines) {
    for (const c of l.cls) {
      const key = `${c.type}|${c.category}`;
      const prev = clsTotals.get(key);
      if (prev) prev.cents += c.cents;
      else clsTotals.set(key, { ...c });
    }
  }

  const payments = inv.paymentMethods ?? [];
  if (payments.length === 0 && RETAIL_TYPES.has(String(header.invoiceType))) {
    fail('PAYMENT_REQUIRED', `retail documents (${header.invoiceType}) need paymentMethods — myDATA answers error 204 otherwise`);
  }
  const paymentRows = payments.map((p, i) => {
    if (p.amount === undefined && payments.length > 1) {
      fail('PAYMENT_AMOUNT_REQUIRED', `paymentMethods[${i}].amount is required when there are several payments`);
    }
    const cents = p.amount === undefined ? grossCents : toCents(p.amount);
    if (cents < 0) fail('NEGATIVE_AMOUNT', `paymentMethods[${i}].amount is negative`);
    return { type: p.type, cents };
  });
  if (paymentRows.length) {
    const paid = paymentRows.reduce((s, p) => s + p.cents, 0);
    if (paid !== grossCents) {
      fail('PAYMENT_MISMATCH', `payments add up to ${formatCents(paid)}, the document's gross value is ${formatCents(grossCents)}`);
    }
  }

  const doc = el('invoice', [
    partyXml('issuer', inv.issuer, fail),
    inv.counterpart ? partyXml('counterpart', inv.counterpart, fail) : null,
    el('invoiceHeader', [
      leaf('series', header.series),
      leaf('aa', header.aa),
      leaf('issueDate', isoDate(header.issueDate, fail)),
      leaf('invoiceType', header.invoiceType),
      leaf('currency', currency),
      leaf('exchangeRate', currency === 'EUR' ? undefined : header.exchangeRate),
      // Order matters: the XSD wants correlatedInvoices after currency and exchangeRate.
      ...(header.correlatedInvoices ?? []).map((mark) => leaf('correlatedInvoices', mark)),
    ]),
    paymentRows.length
      ? el('paymentMethods', paymentRows.map((p) =>
          el('paymentMethodDetails', [leaf('type', p.type), leaf('amount', formatCents(p.cents))])))
      : null,
    ...lines.map((l) =>
      el('invoiceDetails', [
        leaf('lineNumber', l.lineNumber),
        leaf('netValue', formatCents(l.netCents)),
        leaf('vatCategory', l.line.vatCategory),
        leaf('vatAmount', formatCents(l.vatCents)),
        leaf('vatExemptionCategory', l.line.vatExemptionCategory),
        leaf('lineComments', l.line.lineComments),
        ...l.cls.map((c) => classificationXml(c)),
      ])),
    el('invoiceSummary', [
      leaf('totalNetValue', formatCents(netCents)),
      leaf('totalVatAmount', formatCents(vatCents)),
      leaf('totalWithheldAmount', '0.00'),
      leaf('totalFeesAmount', '0.00'),
      leaf('totalStampDutyAmount', '0.00'),
      leaf('totalOtherTaxesAmount', '0.00'),
      leaf('totalDeductionsAmount', '0.00'),
      leaf('totalGrossValue', formatCents(grossCents)),
      ...[...clsTotals.values()].map((c) => classificationXml(c)),
    ]),
  ]);
  return doc as string;
}

function classificationXml(c: { type: string; category: string; cents: number }): Node {
  return el('incomeClassification', [
    leaf('icls:classificationType', c.type),
    leaf('icls:classificationCategory', c.category),
    leaf('icls:amount', formatCents(c.cents)),
  ]);
}

function partyXml(tag: string, party: Party, fail: (code: string, message: string) => never): Node {
  let country = (party.country ?? 'GR').trim().toUpperCase();
  if (country === 'EL') country = 'GR'; // the VIES code for Greece, not in the myDATA schema
  const foreign = country !== 'GR';
  const vat = foreign ? String(party.vatNumber ?? '').trim() : normalizeGreekVatNumber(party.vatNumber);
  if (!vat) fail('VAT_REQUIRED', `${tag}.vatNumber is empty`);
  // 000000000 is the placeholder for a counterpart without a VAT number, not a typo.
  const placeholder = tag === 'counterpart' && vat === '000000000';
  if (!foreign && !placeholder && !isValidGreekVatNumber(vat)) {
    fail('INVALID_VAT_NUMBER', `${tag}.vatNumber "${party.vatNumber}" is not a valid Greek VAT number (ΑΦΜ)`);
  }
  if (foreign && tag === 'counterpart' && (!party.name || !party.address)) {
    fail('FOREIGN_PARTY_DETAILS', `${tag}: a non-Greek counterpart needs name and address`);
  }
  return el(tag, [
    leaf('vatNumber', vat),
    leaf('country', country),
    leaf('branch', party.branch ?? 0),
    foreign ? leaf('name', party.name) : null,
    foreign && party.address
      ? el('address', [
          leaf('street', party.address.street),
          leaf('number', party.address.number),
          leaf('postalCode', party.address.postalCode),
          leaf('city', party.address.city),
        ])
      : null,
  ]);
}

function isoDate(value: Date | string, fail: (code: string, message: string) => never): string {
  if (typeof value === 'string') {
    if (!isCalendarDate(value)) fail('BAD_DATE', `issueDate "${value}" is not a real date in YYYY-MM-DD`);
    return value;
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) fail('BAD_DATE', 'issueDate is not a valid date');
  return athensDate(value);
}
