import type { HttpCredential } from "./tools.ts";
import { waitFor } from "./wait.ts";

/**
 * Why a JSON call through a credential failed: no credential was bound, the answer was too large,
 * the origin could not be reached, or it answered with a status that is not a success.
 */
export class HttpJsonError extends Error {
  constructor(
    readonly reason:
      | "credential_unbound"
      | "response_too_large"
      | "unreachable"
      | "status",
    readonly status?: number,
    // words is the provider's message for its refusal, as one printable line. It stays out of the
    // error's message, which a model may read, so a tool decides whether the person sees it.
    options?: ErrorOptions & { words?: string },
  ) {
    super(
      status === undefined ? `http_json_${reason}` : `http_${status}`,
      options,
    );
    this.words = options?.words;
  }

  readonly words: string | undefined;
}

// Resolves the credential afresh for every ask, so a token renewed since the last one is used.
async function resolved(credential: () => Promise<HttpCredential | undefined>) {
  const current = await credential();
  if (current === undefined) throw new HttpJsonError("credential_unbound");
  return current;
}

/**
 * A call made with a credential the person may have signed in for. A call refused with a 401 is
 * asked again while the signed-in token may be renewing, resolving the credential afresh each time.
 * A credential nobody bound fails the call as unavailable.
 */
export async function signedInHttpJson(
  options: Omit<MediatedCall, "credential"> & {
    credential: () => Promise<HttpCredential | undefined>;
    // What the waits between asks sleep with; a test passes its own.
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<unknown> {
  const { credential, sleep = sleepFor, ...call } = options;
  return askingWhileRenewed(
    async () =>
      mediatedHttpJson({ ...call, credential: await resolved(credential) }),
    options.signal,
    sleep,
  );
}

/**
 * The origin still refused the credential after the waits a renewed sign-in gets. The person signs
 * in again, or tries again once the token is renewed.
 */
export class CredentialRefused extends HttpJsonError {
  constructor() {
    super("status", 401);
    this.name = "CredentialRefused";
  }
}

// How long to wait before each new ask after an origin refuses a signed-in token. The hub renews a
// token before it expires, but one the origin rotated early is renewed only once the hub notices.
const RENEWAL_WAITS = [2_000, 5_000, 10_000];

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

const sleepFor = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const refusedCredential = (error: unknown) =>
  error instanceof HttpJsonError && error.status === 401;

/**
 * Makes a call whose 401 may only mean its signed-in token was renewed a moment ago. It asks again
 * after about 2, 5 and 10 seconds, then throws CredentialRefused. No other failure is asked again:
 * a call that timed out, failed on the origin's side or lost its connection may already have
 * taken effect.
 */
async function askingWhileRenewed(
  call: () => Promise<unknown>,
  signal: AbortSignal,
  sleep: (ms: number) => Promise<void>,
) {
  for (const wait of RENEWAL_WAITS) {
    try {
      return await call();
    } catch (error) {
      if (!refusedCredential(error)) throw error;
    }
    await waitFor(sleep, wait, signal);
  }
  try {
    return await call();
  } catch (error) {
    if (refusedCredential(error)) throw new CredentialRefused();
    throw error;
  }
}

/** One JSON call through a credential: where to, what to send, and how much and how long to allow. */
type MediatedCall = {
  credential: HttpCredential;
  path: string;
  body?: unknown;
  // A call with a body is posted and one without is a GET, unless this says otherwise.
  method?: HttpMethod;
  maxResponseBytes: number;
  signal: AbortSignal;
  timeoutMs?: number;
};

/**
 * One JSON call through a credential. Of a refusal's body only the provider's message is kept, as
 * the error's words.
 */
async function mediatedHttpJson(options: MediatedCall): Promise<unknown> {
  const { credential } = options;
  let response: Response;
  try {
    const request: RequestInit = {
      method: options.method ?? "GET",
      credentials: "omit",
      // A redirect could carry the credential's header to an address it is not pinned to.
      redirect: "manual",
      signal: AbortSignal.any([
        options.signal,
        AbortSignal.timeout(options.timeoutMs ?? 15_000),
      ]),
    };
    if (options.body !== undefined) {
      request.method = options.method ?? "POST";
      request.headers = { "content-type": "application/json" };
      request.body = JSON.stringify(options.body);
    }
    response = await credential.fetch(options.path, request);
  } catch (error) {
    // The caller's own cancellation is not the origin's failure.
    if (options.signal.aborted) throw error;
    throw new HttpJsonError("unreachable", undefined, { cause: error });
  }
  if (!response.ok) {
    const words = refusalWords(await response.text());
    throw new HttpJsonError(
      "status",
      response.status,
      words === undefined ? undefined : { words },
    );
  }
  // A call answered with nothing, such as a delete, has done what it asked.
  if (response.status === 204) {
    await response.body?.cancel();
    return undefined;
  }
  const body = await cappedBody(response, options.maxResponseBytes);
  if (body.length === 0) return undefined;
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
}

// The message of a refusal whose body is a JSON object with one; a body that is not JSON has none.
function refusalWords(text: string) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  if (!value || typeof value !== "object" || !("message" in value))
    return undefined;
  return providerLine(value.message);
}

/**
 * The body of a response, refused as response_too_large once it passes maxBytes without reading
 * the rest: at once when it declares a longer length, else as soon as it streams past it.
 */
export async function cappedBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () => new HttpJsonError("response_too_large");
  if (Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw tooLarge();
  }
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.length;
      if (length > maxBytes) throw tooLarge();
      chunks.push(next.value);
    }
  } finally {
    await reader.cancel();
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * A provider's message as one printable line of at most 300 characters, or undefined for none.
 * Control characters could forge lines in whatever shows the message, and nothing else bounds its
 * length.
 */
export function providerLine(text: unknown): string | undefined {
  if (typeof text !== "string") return undefined;
  const line = text
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  return line === "" ? undefined : line;
}
