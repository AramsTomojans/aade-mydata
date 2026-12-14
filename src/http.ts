import { AadeError, AuthError, HttpError, TimeoutError } from './errors.ts';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface RequestOptions {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  fetch: FetchLike;
  /** Error code prefix, e.g. "MYDATA" or "GSIS". */
  service: string;
  /** The call changes data on the other side, so a cut-off call has an unknown outcome. */
  changesData?: boolean;
}

/** One HTTP call with a timeout, typed errors and the body read as text. */
export async function request(opts: RequestOptions): Promise<{ status: number; body: string }> {
  let status: number;
  let body: string;
  try {
    const init: RequestInit = {
      method: opts.method,
      headers: opts.headers,
      signal: AbortSignal.timeout(opts.timeoutMs),
    };
    if (opts.body !== undefined) init.body = opts.body;
    const res = await opts.fetch(opts.url, init);
    status = res.status;
    // Inside the try: the timeout and connection errors can also hit while the body streams in.
    body = await res.text();
  } catch (err) {
    const outcomeUnknown = opts.changesData === true;
    const unknownNote = outcomeUnknown ? ' The request may have been registered: check before sending again.' : '';
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new TimeoutError(`${opts.service}_TIMEOUT`, `${opts.service} did not answer within ${opts.timeoutMs} ms.${unknownNote}`, { cause: err, outcomeUnknown });
    }
    throw new AadeError(`${opts.service}_UNREACHABLE`, `Connection to ${opts.service} failed.${unknownNote}`, { cause: err, outcomeUnknown });
  }
  if (status === 401 || status === 403) {
    throw new AuthError(`${opts.service}_INVALID_CREDENTIALS`, `${opts.service} rejected the credentials (HTTP ${status})`);
  }
  if (status < 200 || status >= 300) throw new HttpError(opts.service, status, body);
  return { status, body };
}
