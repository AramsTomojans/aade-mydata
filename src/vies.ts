import { type FetchLike } from './http.ts';

export interface ViesResult {
  /** false when VIES could not answer: the number is unconfirmed, not invalid. */
  available: boolean;
  valid: boolean;
  countryCode: string;
  vatNumber: string;
  name: string | null;
  address: string | null;
  /** Why it is unavailable: BAD_INPUT, MS_UNAVAILABLE, MS_MAX_CONCURRENT_REQ, TIMEOUT, HTTP_503, … */
  reason: string | null;
}

/** VIES uses "EL" for Greece; every other member state its ISO code. */
export function viesCountryCode(country: string): string {
  const cc = String(country ?? '').trim().toUpperCase();
  return cc === 'GR' ? 'EL' : cc;
}

function clean(v: unknown): string | null {
  return typeof v === 'string' && v.trim() && v.trim() !== '---' ? v.trim() : null;
}

/**
 * Validate an EU VAT number with the official VIES REST API.
 *
 * Never throws. Member-state registries go down often, and "could not check"
 * must stay distinguishable from "invalid": do not grant 0% intra-community
 * VAT on `available: false`. Default timeout 8 s.
 */
export async function checkVies(
  country: string,
  vatNumber: string,
  options: { timeoutMs?: number; fetch?: FetchLike } = {},
): Promise<ViesResult> {
  const countryCode = viesCountryCode(country);
  let number = String(vatNumber ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  // People paste the number with its prefix: "EL…", "GR…", "DE…".
  for (const prefix of [countryCode, countryCode === 'EL' ? 'GR' : '']) {
    if (prefix && number.startsWith(prefix)) number = number.slice(prefix.length);
  }
  const base = { countryCode, vatNumber: number, name: null, address: null };
  if (!/^[A-Z]{2}$/.test(countryCode) || !number) {
    return { ...base, available: false, valid: false, reason: 'BAD_INPUT' };
  }
  const unavailable = (reason: string): ViesResult => ({ ...base, available: false, valid: false, reason });
  const fetchImpl = options.fetch ?? ((input: string, init: RequestInit) => fetch(input, init));
  try {
    const res = await fetchImpl(
      `https://ec.europa.eu/taxation_customs/vies/rest-api/ms/${countryCode}/vat/${encodeURIComponent(number)}`,
      { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(options.timeoutMs ?? 8_000) },
    );
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    // Errors come back as errorWrappers, sometimes with HTTP 200, sometimes not.
    const wrapped = Array.isArray(json?.['errorWrappers']) ? (json['errorWrappers'] as Record<string, unknown>[]) : [];
    const wrappedError = wrapped.map((w) => w['error']).find((e): e is string => typeof e === 'string');
    if (wrappedError) return unavailable(wrappedError);
    if (!res.ok) return unavailable(`HTTP_${res.status}`);
    if (!json || json['actionSucceed'] === false) return unavailable('BAD_RESPONSE');
    // When a member state is down VIES answers 200 with userError set.
    const userError = typeof json['userError'] === 'string' ? json['userError'] : null;
    if (userError && userError !== 'VALID' && userError !== 'INVALID') return unavailable(userError);
    if (typeof json['isValid'] !== 'boolean') return unavailable('BAD_RESPONSE');
    return { ...base, available: true, valid: json['isValid'], name: clean(json['name']), address: clean(json['address']), reason: null };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    return unavailable(name === 'TimeoutError' || name === 'AbortError' ? 'TIMEOUT' : 'UNREACHABLE');
  }
}
