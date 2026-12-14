/**
 * Every error the library throws extends AadeError and carries a stable `code`,
 * so callers can branch on it without parsing messages.
 *
 * A rejected document is NOT an error: myDATA answers HTTP 200 with
 * statusCode "ValidationError" and the library returns that as data.
 * Errors are for calls that failed, or whose outcome is unknown: see
 * `outcomeUnknown`.
 */
export class AadeError extends Error {
  readonly code: string;
  /**
   * True when a request that changes data (SendInvoices, CancelInvoice) was
   * cut off by a timeout or a broken connection. AADE may have registered it
   * anyway: look it up (requestTransmittedDocs) before sending again.
   */
  readonly outcomeUnknown: boolean;
  constructor(code: string, message: string, options?: ErrorOptions & { outcomeUnknown?: boolean }) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
    this.outcomeUnknown = options?.outcomeUnknown ?? false;
  }
}

/** The library is used wrongly: missing credentials, impossible options. A bug in the caller. */
export class ConfigError extends AadeError {}

/** The input could not become a valid document. Raised before anything is sent. */
export class InvoiceInputError extends AadeError {}

/** 401/403 from myDATA, or GSIS refusing the username/password. */
export class AuthError extends AadeError {}

/** The service did not answer within the timeout. Check `outcomeUnknown`. */
export class TimeoutError extends AadeError {}

/** The service answered with a non-2xx status that is not an auth problem. */
export class HttpError extends AadeError {
  readonly status: number;
  /** First 500 characters of the body, for logs. */
  readonly body: string;
  constructor(service: string, status: number, body: string) {
    super(`${service}_HTTP_${status}`, `${service} answered HTTP ${status}`);
    this.status = status;
    this.body = body.slice(0, 500);
  }
}

/** The service answered 2xx with something that is not the expected XML/JSON. */
export class BadResponseError extends AadeError {}

/** GSIS: the VAT number is not known to the Greek tax registry. */
export class VatNotFoundError extends AadeError {}
