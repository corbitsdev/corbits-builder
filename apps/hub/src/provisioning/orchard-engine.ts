// Error messages leave out response bodies, which may echo a VM's startup script and its token.
const API_PREFIX = "/v1";
const REQUEST_TIMEOUT_MS = 30_000;

export class OrchardError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Orchard did not answer at all, as opposed to answering with an error. */
export class OrchardUnreachableError extends Error {}

type OrchardRequestOpts = {
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
};

export type OrchardAccount = {
  readonly name: string;
  readonly token: string;
};

export type OrchardEngine = {
  /** The controller address, without credentials. */
  readonly url: string;
  request(
    method: string,
    path: string,
    opts?: OrchardRequestOpts,
  ): Promise<unknown>;
};

function requestSignal(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  if (signal === undefined) return timeout;
  return AbortSignal.any([signal, timeout]);
}

function requestHeaders(
  account: OrchardAccount | undefined,
  hasBody: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (hasBody) headers["content-type"] = "application/json";
  if (account !== undefined)
    headers.authorization = `Basic ${btoa(`${account.name}:${account.token}`)}`;
  return headers;
}

/** A client for an Orchard controller's REST API, with a service account's basic auth when one is given. */
export function connectOrchard(
  url: string,
  account?: OrchardAccount,
): OrchardEngine {
  const address = new URL(url);
  if (address.username || address.password)
    throw new Error("Orchard URL must not contain credentials");
  if (address.protocol !== "http:" && address.protocol !== "https:")
    throw new Error(`Orchard URL ${url} must be http:// or https://`);
  const base = `${address.origin}${API_PREFIX}`;

  return {
    url: address.origin,
    async request(method, path, { body, signal } = {}) {
      let response: Response;
      try {
        response = await fetch(`${base}${path}`, {
          method,
          signal: requestSignal(signal),
          headers: requestHeaders(account, body !== undefined),
          ...(body !== undefined && { body: JSON.stringify(body) }),
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new OrchardUnreachableError(
          `Orchard at ${address.origin} did not answer ${method} ${path}`,
          { cause: error },
        );
      }
      const text = await response.text();
      if (!response.ok)
        throw new OrchardError(
          response.status,
          `Orchard ${method} ${path} failed (${String(response.status)})`,
        );
      if (text === "") return null;
      return JSON.parse(text);
    },
  };
}
