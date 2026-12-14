import { XMLParser } from 'fast-xml-parser';
import { isValidGreekVatNumber, normalizeGreekVatNumber } from '../vatNumber.ts';
import { AadeError, AuthError, BadResponseError, ConfigError, InvoiceInputError, VatNotFoundError } from '../errors.ts';
import { type FetchLike, request } from '../http.ts';
import { athensDate } from '../date.ts';
import { str } from '../mydata/response.ts';
import { esc } from '../mydata/xml.ts';

/** GSIS RgWsPublic2: the Greek tax registry's "who is this VAT number" service. */
export const GSIS_URL = 'https://www1.gsis.gr/wsaade/RgWsPublic2/RgWsPublic2';

export interface GsisCredentials {
  /**
   * Special TAXISnet account for this service — NOT the myDATA key and not
   * the normal TAXISnet login. Created at https://www1.aade.gr/sgsisapps/tokenservices/protected/displayConsole.htm
   */
  username: string;
  password: string;
}

export interface LookupOptions {
  /** VAT number of the business making the call. Optional. */
  calledBy?: string;
  /** Registry state as of this date. Default today. */
  asOnDate?: Date;
  timeoutMs?: number;
  fetch?: FetchLike;
}

export interface CompanyActivity {
  code: string;
  description: string | null;
  /** "1" main activity, "2" secondary, … */
  kind: string | null;
  kindDescription: string | null;
}

export interface CompanyInfo {
  vatNumber: string;
  isActive: boolean;
  legalName: string | null;
  commercialTitle: string | null;
  legalStatus: string | null;
  /** Tax office (ΔΟΥ) code and name. */
  doyCode: string | null;
  doyName: string | null;
  street: string | null;
  streetNumber: string | null;
  postalCode: string | null;
  city: string | null;
  registrationDate: string | null;
  stopDate: string | null;
  /** Natural person vs legal entity, as GSIS describes it. */
  personType: string | null;
  activities: CompanyActivity[];
}

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false });

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Walk a parsed XML tree; undefined as soon as a step is missing. */
function at(value: unknown, ...path: string[]): unknown {
  let cur = value;
  for (const key of path) {
    if (!isObj(cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

const text = str;


/** SOAP 1.2 envelope. Every interpolated value is escaped — passwords contain "&" and "<" too. */
export function buildGsisEnvelope(vatNumber: string, creds: GsisCredentials, options: LookupOptions = {}): string {
  return (
    '<env:Envelope xmlns:env="http://www.w3.org/2003/05/soap-envelope"' +
    ' xmlns:ns1="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"' +
    ' xmlns:ns2="http://rgwspublic2/RgWsPublic2Service" xmlns:ns3="http://rgwspublic2/RgWsPublic2">' +
    '<env:Header><ns1:Security><ns1:UsernameToken>' +
    `<ns1:Username>${esc(creds.username)}</ns1:Username>` +
    `<ns1:Password>${esc(creds.password)}</ns1:Password>` +
    '</ns1:UsernameToken></ns1:Security></env:Header>' +
    '<env:Body><ns2:rgWsPublic2AfmMethod><ns2:INPUT_REC>' +
    (options.calledBy ? `<ns3:afm_called_by>${esc(options.calledBy)}</ns3:afm_called_by>` : '<ns3:afm_called_by/>') +
    `<ns3:afm_called_for>${esc(vatNumber)}</ns3:afm_called_for>` +
    `<ns3:as_on_date>${athensDate(options.asOnDate ?? new Date())}</ns3:as_on_date>` +
    '</ns2:INPUT_REC></ns2:rgWsPublic2AfmMethod></env:Body></env:Envelope>'
  );
}

/**
 * Parse the GSIS answer. Exported for tests and for callers with their own transport.
 *
 * Errors are told apart on purpose: "the service is down" must not look like
 * "this VAT number is wrong", or people start editing a correct number while the tax
 * office is offline.
 */
export function parseGsisResponse(xml: string): CompanyInfo {
  let parsed: unknown;
  try {
    parsed = parser.parse(xml);
  } catch (err) {
    throw new BadResponseError('GSIS_BAD_RESPONSE', 'GSIS answered with invalid XML', { cause: err });
  }
  const result = at(parsed, 'Envelope', 'Body', 'rgWsPublic2AfmMethodResponse', 'result', 'rg_ws_public2_result_rtType');
  if (!isObj(result)) throw new BadResponseError('GSIS_BAD_RESPONSE', 'GSIS answered in an unexpected shape');

  // error_rec is present on success too, with empty fields: only a code means an error.
  const errorCode = text(at(result, 'error_rec', 'error_code'));
  if (errorCode) {
    const errorDescr = text(at(result, 'error_rec', 'error_descr')) ?? errorCode;
    if (/TOKEN|AUTHENTICAT|USERNAME|PASSWORD/i.test(errorCode)) {
      throw new AuthError(`GSIS_${errorCode}`, `GSIS refused the credentials: ${errorDescr}`);
    }
    // Problems with the CALLER's own VAT number (options.calledBy) must not look
    // like "the customer's VAT number is unknown".
    if (/CALLED_BY/i.test(errorCode)) {
      throw new AadeError(`GSIS_${errorCode}`, `GSIS refused the caller's VAT number (calledBy): ${errorDescr}`);
    }
    // Seen live: RG_WS_PUBLIC_TAXPAYER_NF for a VAT number with a valid check digit that is not registered.
    if (/TAXPAYER_NF|WRONG_AFM|AFM_CALLED_FOR/i.test(errorCode)) {
      throw new VatNotFoundError(`GSIS_${errorCode}`, errorDescr);
    }
    throw new AadeError(`GSIS_${errorCode}`, `GSIS refused the request: ${errorDescr}`);
  }

  const basic = result['basic_rec'];
  if (!isObj(basic) || !text(basic['afm'])) throw new VatNotFoundError('GSIS_VAT_NOT_FOUND', 'The VAT number is not in the registry');

  // No tag means no activities; a single activity comes as an object, not an array.
  const rawActs = at(result, 'firm_act_tab', 'item');
  const acts = (Array.isArray(rawActs) ? rawActs : rawActs ? [rawActs] : []).filter(isObj);

  return {
    vatNumber: text(basic['afm']) as string,
    // deactivation_flag: 1 active, 2 deactivated. The description is the fallback for older answers.
    isActive: text(basic['deactivation_flag']) === '1' || text(basic['deactivation_flag_descr']) === 'ΕΝΕΡΓΟΣ ΑΦΜ',
    legalName: text(basic['onomasia']),
    commercialTitle: text(basic['commer_title']),
    legalStatus: text(basic['legal_status_descr']),
    doyCode: text(basic['doy']),
    doyName: text(basic['doy_descr']),
    street: text(basic['postal_address']),
    streetNumber: text(basic['postal_address_no']),
    postalCode: text(basic['postal_zip_code']),
    city: text(basic['postal_area_description']),
    registrationDate: text(basic['regist_date']),
    stopDate: text(basic['stop_date']),
    personType: text(basic['i_ni_flag_descr']),
    activities: acts
      .map((a) => ({
        code: text(a['firm_act_code']) ?? '',
        description: text(a['firm_act_descr']),
        kind: text(a['firm_act_kind']),
        kindDescription: text(a['firm_act_kind_descr']),
      }))
      .filter((a) => a.code),
  };
}

/** Company card for a Greek VAT number (ΑΦΜ): legal name, tax office, address, activity codes (ΚΑΔ). */
export async function lookupVatNumber(vatNumber: string, creds: GsisCredentials, options: LookupOptions = {}): Promise<CompanyInfo> {
  const normalized = normalizeGreekVatNumber(vatNumber);
  if (!isValidGreekVatNumber(normalized)) throw new InvoiceInputError('INVALID_VAT_NUMBER', `"${vatNumber}" is not a valid Greek VAT number (ΑΦΜ)`);
  if (!creds?.username || !creds?.password) {
    throw new ConfigError('GSIS_NOT_CONFIGURED', 'GSIS username and password are required');
  }
  const { body } = await request({
    url: GSIS_URL,
    method: 'POST',
    headers: { 'content-type': 'application/soap+xml; charset=utf-8' },
    body: buildGsisEnvelope(normalized, creds, options),
    timeoutMs: options.timeoutMs ?? 15_000,
    fetch: options.fetch ?? ((input, init) => fetch(input, init)),
    service: 'GSIS',
  });
  return parseGsisResponse(body);
}
