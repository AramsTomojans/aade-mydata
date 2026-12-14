/**
 * Greek VAT number (ΑΦΜ) check: 9 digits where the last one is a check digit.
 * Catches typos before a round trip to myDATA or GSIS.
 *
 *   check = (Σ d[i] · 2^(8-i), i = 0..7) mod 11 mod 10
 */
export function isValidGreekVatNumber(value: string): boolean {
  const digits = String(value ?? '').trim();
  if (!/^\d{9}$/.test(digits) || digits === '000000000') return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    sum += Number(digits[i]) * 2 ** (8 - i);
  }
  return (sum % 11) % 10 === Number(digits[8]);
}

/** Strips the "EL" prefix and spaces that people paste from VIES or invoices. */
export function normalizeGreekVatNumber(value: string): string {
  return String(value ?? '').replace(/\s+/g, '').replace(/^(EL|GR)/i, '');
}
