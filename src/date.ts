const athens = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Athens',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * The calendar day in Greece for an instant, as YYYY-MM-DD.
 *
 * Not the server's local day: servers usually run in UTC, and a receipt
 * issued at 00:30 in Athens is still 22:30 of the previous day in UTC.
 */
export function athensDate(instant: Date): string {
  return athens.format(instant); // en-CA formats as YYYY-MM-DD
}

/** True for a real calendar date written as YYYY-MM-DD ("2026-02-30" is false). */
export function isCalendarDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}
