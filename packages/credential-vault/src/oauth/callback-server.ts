// The loopback listener a model provider's sign-in redirects to. The port is the one in the
// provider's registered redirect_uri, so it is fixed rather than chosen. The listener binds loopback
// only: the redirect carries the authorization code over plain HTTP, and a routable bind would put
// it on the network.
import { lookup } from "node:dns/promises";
import { createServer } from "node:http";
import { isIP } from "node:net";

export type CallbackFailureCode =
  | "state_mismatch"
  | "provider_error"
  | "no_code";

/** Why a login ended without a code; `aborted` when it was cancelled or timed out. */
export class OAuthCallbackError extends Error {
  readonly code: CallbackFailureCode | "aborted";
  constructor(code: CallbackFailureCode | "aborted") {
    super(`sign-in ended: ${code}`);
    this.name = "OAuthCallbackError";
    this.code = code;
  }
}

export type CallbackServer = {
  waitForCode(signal: AbortSignal): Promise<string>;
  close(): void;
};

const SIGNED_IN =
  "<!doctype html><meta charset=utf-8><title>Signed in</title><p>Signed in. You can close this tab.";

// A refused redirect is shown as a fixed reason. The provider's own `error` parameter is a code
// chosen by whoever crafted the link, so it is not echoed.
const SIGN_IN_FAILED: Readonly<Record<CallbackFailureCode, string>> = {
  state_mismatch: "this page is no longer the sign-in being waited for",
  provider_error: "the provider refused the authorization",
  no_code: "the provider sent no authorization back",
};
const failedHtml = (code: CallbackFailureCode) =>
  `<!doctype html><meta charset=utf-8><title>Sign-in failed</title><p>Sign-in failed: ${SIGN_IN_FAILED[code]}.`;

const isLoopback = (address: string) =>
  address === "::1" || (isIP(address) === 4 && address.startsWith("127."));

async function loopbackAddress(host: string): Promise<string> {
  let addresses: string[];
  try {
    addresses =
      isIP(host) !== 0
        ? [host]
        : (await lookup(host, { all: true, verbatim: true })).map(
            ({ address }) => address,
          );
  } catch {
    throw new Error(`The sign-in callback host ${host} does not resolve`);
  }
  if (addresses.length === 0 || !addresses.every(isLoopback))
    throw new Error(`The sign-in callback host ${host} is not loopback`);
  // IPv4 first, so `localhost` binds the family a browser most often tries first.
  return addresses.find((address) => isIP(address) === 4) ?? addresses[0]!;
}

/** The host, port and path a redirect_uri names; its port must be explicit. */
export function callbackTarget(redirectUri: string) {
  const url = new URL(redirectUri);
  const port = Number(url.port);
  if (!Number.isInteger(port) || port <= 0)
    throw new Error("The sign-in redirect_uri must name a loopback port");
  return {
    host: url.hostname.replace(/^\[(.*)\]$/, "$1"),
    port,
    path: url.pathname,
  };
}

/**
 * Listens for the redirect that carries `expectedState`. The state is bound before listening, so a
 * redirect that arrives the instant the socket opens is checked. The outcome is buffered until
 * `waitForCode`, so an early failure is never an unhandled rejection.
 */
export async function startCallbackServer(
  expectedState: string,
  redirectUri: string,
): Promise<CallbackServer> {
  const target = callbackTarget(redirectUri);
  const bind = await loopbackAddress(target.host);
  let outcome: { code: string } | { error: OAuthCallbackError } | undefined;
  let waiter:
    | { resolve(code: string): void; reject(error: Error): void }
    | undefined;
  let wait: Promise<string> | undefined;
  const finish = (next: { code: string } | { error: OAuthCallbackError }) => {
    if (outcome !== undefined) return;
    outcome = next;
    if (waiter === undefined) return;
    if ("error" in next) waiter.reject(next.error);
    else waiter.resolve(next.code);
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== target.path) {
      response.statusCode = 404;
      response.end("Not found");
      return;
    }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.setHeader("cache-control", "no-store");
    response.setHeader("referrer-policy", "no-referrer");
    // Refused, and the wait goes on: anything on this machine can reach a loopback port, and a
    // redirect that is not this login's (a stale tab, a crafted link) must not end it.
    if (url.searchParams.get("state") !== expectedState) {
      response.statusCode = 400;
      response.end(failedHtml("state_mismatch"));
      return;
    }
    const code = url.searchParams.get("code");
    const failure: CallbackFailureCode | undefined =
      url.searchParams.get("error") !== null
        ? "provider_error"
        : code === null || code === ""
          ? "no_code"
          : undefined;
    if (failure !== undefined || code === null) {
      response.statusCode = 400;
      response.end(failedHtml(failure ?? "no_code"));
      finish({ error: new OAuthCallbackError(failure ?? "no_code") });
      return;
    }
    response.statusCode = 200;
    response.end(SIGNED_IN);
    finish({ code });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(
        new Error(
          error.code === "EADDRINUSE"
            ? `The sign-in callback port ${String(target.port)} is in use`
            : `The sign-in callback could not listen on ${bind}:${String(target.port)}`,
        ),
      );
    });
    server.listen(target.port, bind, resolve);
  });

  const aborted = () => finish({ error: new OAuthCallbackError("aborted") });
  return {
    waitForCode(signal) {
      if (signal.aborted) aborted();
      else signal.addEventListener("abort", aborted, { once: true });
      wait ??= new Promise<string>((resolve, reject) => {
        if (outcome === undefined) waiter = { resolve, reject };
        else if ("error" in outcome) reject(outcome.error);
        else resolve(outcome.code);
      });
      return wait;
    },
    // Closing ends the wait: whoever closes before a code arrives has given up on it.
    close() {
      server.close();
      aborted();
    },
  };
}
