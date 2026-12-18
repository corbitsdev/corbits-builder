import type { Fetch } from "./api.ts";

const ORIGIN = "https://api.cloudflare.com";
const NEW_ACCOUNT = "POST /client/v4/provisioning/previews";

// Builder's credential proxy keeps a new temporary account's token and the link to keep it, and
// leaves both out of its answer, so the sandbox never sees them. The publish logic needs a value in
// each place, so these stand in: a request that carries the stand-in token is sent without it, and
// the proxy adds the real one. The stand-in link is never recorded (see sandbox-hub.ts).
export const HELD_TOKEN = "held-by-builder";
export const HELD_LINK = "https://held-by-builder.invalid/";

/**
 * A fetch that sends Cloudflare API calls through the credential proxy at `proxy`, the address the
 * agent's credentials note gives for cloudflare. Builder adds the saved key there unless the call
 * brings its own authorization.
 */
export function proxiedFetch(proxy: string): Fetch {
  const base = proxy.replace(/\/+$/, "");
  return async (url, init) => {
    if (!url.startsWith(`${ORIGIN}/`)) return fetch(url, init);
    const path = url.slice(ORIGIN.length);
    const headers = new Headers(init.headers);
    if (headers.get("authorization") === `Bearer ${HELD_TOKEN}`)
      headers.delete("authorization");
    const response = await fetch(`${base}${path}`, { ...init, headers });
    if (
      `${init.method ?? "GET"} ${path.split("?")[0]}` !== NEW_ACCOUNT ||
      !response.ok
    )
      return response;
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null || !("result" in body))
      return Response.json(body, response);
    const { result } = body as {
      result?: {
        account?: Record<string, unknown>;
        claim?: Record<string, unknown>;
      };
    };
    if (result?.account) result.account["apiToken"] ??= HELD_TOKEN;
    if (result?.claim) result.claim["url"] ??= HELD_LINK;
    return Response.json(body, {
      status: response.status,
      headers: response.headers,
    });
  };
}

/**
 * The fetch that sends the person's saved key, or undefined when none is saved. The proxy says
 * which it did on the first call: x-builder-credential is added for the saved key, none when it had
 * nothing to add, and held when it sent a temporary account's token. A held token is not the
 * person's key, so only added counts: otherwise a retry would publish as their own account and
 * clear the link to keep the temporary one.
 */
export async function savedKey(
  proxy: string,
  signal: AbortSignal,
): Promise<Fetch | undefined> {
  const through = proxiedFetch(proxy);
  const probe = await through(`${ORIGIN}/client/v4/user/tokens/verify`, {
    method: "GET",
    signal,
  });
  await probe.body?.cancel();
  return probe.headers.get("x-builder-credential") === "added"
    ? through
    : undefined;
}
