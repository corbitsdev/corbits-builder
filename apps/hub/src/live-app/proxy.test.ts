import { afterEach, expect, test } from "bun:test";
import http from "node:http";
import { createLiveAppProxy } from "./proxy.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  const errors: unknown[] = [];
  for (const cleanup of cleanups.splice(0)) {
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, "cleanup failed");
});

function startProxy(onRequest?: (request: Request) => Response) {
  let received: Headers | undefined;
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      received = request.headers;
      if (onRequest) return onRequest(request);
      return new Response("ok");
    },
  });
  const targetOrigin = `http://127.0.0.1:${String(upstream.port)}`;
  const proxy = createLiveAppProxy({
    hostname: "127.0.0.1",
    publicOrigin: new URL("http://127.0.0.1:8800"),
    hubCookiePrefix: "builder_session",
    authorize: async () => true,
  });
  cleanups.push(() => {
    proxy.close();
    void upstream.stop(true);
  });
  const proxyOrigin = proxy.expose(
    { tenantId: "tenant-1", projectId: "project-1" },
    targetOrigin,
  );
  return {
    proxyOrigin,
    targetOrigin,
    targetHost: new URL(targetOrigin).host,
    received: () => received,
  };
}

test("rewrites matching Origin and Referer, strips forwarded headers, and aligns Host", async () => {
  const { proxyOrigin, targetOrigin, targetHost, received } = startProxy();
  const response = await fetch(`${proxyOrigin}/submit`, {
    method: "POST",
    headers: {
      origin: proxyOrigin,
      referer: `${proxyOrigin}/items/42?tab=edit`,
      "x-forwarded-host": "builder.example",
      "x-forwarded-proto": "https",
      forwarded: "for=203.0.113.10;proto=https;host=builder.example",
    },
  });
  expect(response.status).toBe(200);
  expect(received()?.get("host")).toBe(targetHost);
  expect(received()?.get("origin")).toBe(targetOrigin);
  expect(received()?.get("referer")).toBe(`${targetOrigin}/items/42?tab=edit`);
  expect(received()?.get("x-forwarded-host")).toBeNull();
  expect(received()?.get("x-forwarded-proto")).toBeNull();
  expect(received()?.get("forwarded")).toBeNull();
});

test("rewrites bare matching Referer without a trailing slash", async () => {
  const { proxyOrigin, targetOrigin, received } = startProxy();
  const response = await fetch(`${proxyOrigin}/submit`, {
    method: "POST",
    headers: { origin: proxyOrigin, referer: proxyOrigin },
  });
  expect(response.status).toBe(200);
  expect(received()?.get("origin")).toBe(targetOrigin);
  expect(received()?.get("referer")).toBe(`${targetOrigin}/`);
});

test.each([
  {
    name: "foreign cross-origin headers",
    headers: () => ({
      origin: "https://evil.example",
      referer: "https://evil.example/phish?x=1",
    }),
    expected: () => ({
      origin: "https://evil.example",
      referer: "https://evil.example/phish?x=1",
    }),
  },
  {
    name: "prefix-spoofed headers",
    headers: (proxyOrigin: string) => ({
      origin: `${proxyOrigin}9`,
      referer: `${proxyOrigin}9/path?x=1`,
    }),
    expected: (proxyOrigin: string) => ({
      origin: `${proxyOrigin}9`,
      referer: `${proxyOrigin}9/path?x=1`,
    }),
  },
  {
    name: "null Origin",
    headers: () => ({ origin: "null" }),
    expected: () => ({ origin: "null", referer: null }),
  },
  {
    name: "missing Origin and Referer",
    headers: () => ({}),
    expected: () => ({ origin: null, referer: null }),
  },
])("leaves $name untouched", async ({ headers, expected }) => {
  const { proxyOrigin, received } = startProxy();
  const response = await fetch(`${proxyOrigin}/submit`, {
    method: "POST",
    headers: headers(proxyOrigin),
  });
  expect(response.status).toBe(200);
  const want = expected(proxyOrigin);
  expect(received()?.get("origin")).toBe(want.origin);
  expect(received()?.get("referer")).toBe(want.referer);
});

test("blocks protocol-relative paths that escape the upstream origin", async () => {
  const { proxyOrigin, received } = startProxy();
  const { hostname, port } = new URL(proxyOrigin);
  // Send raw wire path because Bun fetch collapses leading slashes before sending.
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const req = http.request(
      { hostname, port, path: "//evil.example/x", method: "GET" },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      },
    );
    req.on("error", reject);
    req.end();
  });
  expect(status).toBe(400);
  expect(received()).toBeUndefined();
});

test("rejects cross-origin WebSocket upgrades with 403", async () => {
  const { proxyOrigin } = startProxy();
  const response = await fetch(`${proxyOrigin}/ws`, {
    headers: {
      upgrade: "websocket",
      connection: "Upgrade",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      "sec-websocket-version": "13",
      origin: "https://evil.example",
    },
  });
  expect(response.status).toBe(403);
  expect(await response.text()).toBe("Cross-origin WebSocket refused");
});

test("rewrites only exact upstream origin in Location redirects", async () => {
  let location = "";
  const { proxyOrigin, targetOrigin } = startProxy(
    () => new Response(null, { status: 302, headers: { location } }),
  );

  location = `${targetOrigin}1/x`;
  const spoofed = await fetch(`${proxyOrigin}/go`, { redirect: "manual" });
  expect(spoofed.headers.get("location")).toBe(`${targetOrigin}1/x`);

  location = `${targetOrigin}/dashboard`;
  const matched = await fetch(`${proxyOrigin}/go`, { redirect: "manual" });
  expect(matched.headers.get("location")).toBe(`${proxyOrigin}/dashboard`);

  location = `${targetOrigin}//evil.example`;
  const doubleSlash = await fetch(`${proxyOrigin}/go`, { redirect: "manual" });
  expect(doubleSlash.headers.get("location")).toBe(
    `${proxyOrigin}//evil.example`,
  );

  location = `${targetOrigin}?next=1#top`;
  const queryAndHash = await fetch(`${proxyOrigin}/go`, { redirect: "manual" });
  expect(queryAndHash.headers.get("location")).toBe(
    `${proxyOrigin}/?next=1#top`,
  );
});
