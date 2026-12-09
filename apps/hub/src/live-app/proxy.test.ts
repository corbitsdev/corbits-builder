import { afterEach, expect, test } from "bun:test";
import { createLiveAppProxy } from "./proxy.ts";

const SCOPE = { tenantId: "tenant", projectId: "project" };

const proxy = createLiveAppProxy({
  hostname: "127.0.0.1",
  publicOrigin: new URL("http://127.0.0.1"),
  hubCookiePrefix: "hub_",
  authorize: () => Promise.resolve(true),
});

afterEach(() => proxy.close());

function closedPort() {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = server.port;
  void server.stop(true);
  return String(port);
}

test("a page the app could not answer makes a frame of the app load again", async () => {
  const target = `http://127.0.0.1:${closedPort()}`;
  const shown = proxy.expose(SCOPE, target);
  await Bun.sleep(5);

  const asset = await fetch(shown.origin, {
    headers: { "sec-fetch-mode": "no-cors" },
  });
  expect(asset.status).toBe(502);
  expect(proxy.expose(SCOPE, target).reloadAfter).toBe(shown.reloadAfter);

  const page = await fetch(shown.origin, {
    headers: { "sec-fetch-mode": "navigate" },
  });
  expect(page.status).toBe(502);
  expect(proxy.expose(SCOPE, target).reloadAfter).toBeGreaterThan(
    shown.reloadAfter,
  );
});
