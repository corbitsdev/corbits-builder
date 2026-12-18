import { afterAll, expect, test } from "bun:test";
import {
  HELD_LINK,
  HELD_TOKEN,
  proxiedFetch,
  savedKey,
} from "./proxy-fetch.ts";

// A credential proxy that answers like Builder's: it says whether it added a credential and, for a
// new temporary account, hides the token and the link to keep it.
const seen: { path: string; auth: string | null }[] = [];
let sends: "added" | "held" | "none" = "added";
const proxy = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname, search } = new URL(request.url);
    const auth = request.headers.get("authorization");
    seen.push({ path: pathname + search, auth });
    const headers = { "x-builder-credential": auth ? "yours" : sends };
    const answer = (result: unknown, status = 200) =>
      Response.json({ success: true, result }, { status, headers });
    if (pathname.endsWith("/provisioning/previews"))
      return answer(
        { account: { id: "acc-temp" }, claim: { expiresAt: "x" } },
        201,
      );
    return answer([]);
  },
});
afterAll(() => proxy.stop(true));
const address = `http://127.0.0.1:${String(proxy.port)}/grant-token/cloudflare`;

test("a call to Cloudflare goes to the proxy with its path and query, and any other address goes where it says", async () => {
  seen.length = 0;
  const through = proxiedFetch(address);
  await through(
    "https://api.cloudflare.com/client/v4/accounts?per_page=50",
    {},
  );
  expect(seen).toEqual([
    {
      path: "/grant-token/cloudflare/client/v4/accounts?per_page=50",
      auth: null,
    },
  ]);
});

test("a new temporary account's answer gets stand-ins for what the proxy hides, and the stand-in token is never sent", async () => {
  seen.length = 0;
  const through = proxiedFetch(address);
  const made = await through(
    "https://api.cloudflare.com/client/v4/provisioning/previews",
    { method: "POST", body: "{}" },
  );
  const { result } = (await made.json()) as {
    result: { account: Record<string, string>; claim: Record<string, string> };
  };
  expect(result.account["apiToken"]).toBe(HELD_TOKEN);
  expect(result.claim["url"]).toBe(HELD_LINK);
  expect(made.status).toBe(201);

  seen.length = 0;
  await through("https://api.cloudflare.com/client/v4/accounts/acc-temp/x", {
    headers: { authorization: `Bearer ${HELD_TOKEN}` },
  });
  await through("https://api.cloudflare.com/client/v4/accounts/acc-temp/y", {
    headers: { authorization: "Bearer session-jwt" },
  });
  expect(seen.map(({ auth }) => auth)).toEqual([null, "Bearer session-jwt"]);
});

test("a saved key is found only when the proxy says it added one, never for a temporary account's held token", async () => {
  const { signal } = new AbortController();
  sends = "added";
  expect(await savedKey(address, signal)).toBeDefined();
  sends = "none";
  expect(await savedKey(address, signal)).toBeUndefined();
  // A retry after a temporary account was made: the proxy sends that account's token, which must
  // not read as the person's key or publish.keep would be cleared.
  sends = "held";
  expect(await savedKey(address, signal)).toBeUndefined();
});
