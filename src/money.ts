import { InvoiceInputError } from './errors.ts';

/**
 * myDATA checks every sum to the cent (errors 203, 207–209). Floating point
 * does not, so all arithmetic here happens in integer cents.
 */
export function toCents(amount: number): number {
  if (!Number.isFinite(amount)) {
    throw new InvoiceInputError('BAD_AMOUNT', `Not a finite amount: ${amount}`);
  }
  // toFixed first: 1.005 * 100 is 100.49999999999999 in binary floating point.
  return Math.round(Number((amount * 100).toFixed(6)));
}

export function fromCents(cents: number): number {
  return cents / 100;
}

/** "12.30" — the only number format myDATA accepts for amounts. */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * Split a VAT-inclusive amount into net and VAT so that net + vat equals the
 * gross EXACTLY. Rounding net and VAT separately is the classic way to get a
 * document rejected for a one-cent difference.
 */
export function splitGross(grossCents: number, vatRatePercent: number): { netCents: number; vatCents: number } {
  if (!Number.isInteger(grossCents)) {
    throw new InvoiceInputError('BAD_AMOUNT', 'grossCents must be an integer number of cents');
  }
  const netCents = Math.round((grossCents * 100) / (100 + vatRatePercent));
  return { netCents, vatCents: grossCents - netCents };
}
