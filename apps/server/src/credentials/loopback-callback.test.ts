import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { test } from "node:test";
import { startLoopbackCallback } from "./loopback-callback.ts";

// Uses node:test so that `bun test` and `node --test` both run it.

async function start(port = 0) {
  const server = await startLoopbackCallback({
    port,
    path: "/callback",
    state: "right",
    label: "Example",
  });
  const visit = async (target: string) => {
    const response = await fetch(
      `http://127.0.0.1:${String(server.port)}${target}`,
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    return { status: response.status, page: await response.text() };
  };
  return { server, visit };
}

void test("only the right path and state end the wait, and the browser still gets its page", async () => {
  const { server, visit } = await start();
  const closeAfterWait = async () => {
    const code = await server.waitForCode(AbortSignal.timeout(5_000));
    server.close();
    return code;
  };
  const closing = closeAfterWait();
  for (const [target, status] of [
    ["/callback?code=forged", 400],
    ["/callback?code=forged&state=wrong", 400],
    ["/callback?error=denied&state=wrong", 400],
    ["/other?code=forged&state=right", 404],
  ] as const)
    assert.equal((await visit(target)).status, status);
  const { status, page } = await visit("/callback?code=real&state=right");
  assert.equal(status, 200);
  assert.match(page, /Signed in to Example/u);
  assert.equal(await closing, "real");
});

void test("a request target that is not a URL is answered, not thrown", async () => {
  const { server } = await start();
  const socket = connect(server.port, "127.0.0.1");
  socket.write("GET // HTTP/1.1\r\nHost: x\r\n\r\n");
  const [answer] = await once(socket, "data");
  socket.destroy();
  server.close();
  assert.match(String(answer), /^HTTP\/1\.1 404/u);
});

void test("a provider error or a missing code ends the wait without the provider's words", async () => {
  for (const [query, message] of [
    ["error=SECRET&error_description=SECRET&code=x", "provider_error"],
    ["code=", "no_code"],
  ] as const) {
    const { server, visit } = await start();
    const { status, page } = await visit(`/callback?${query}&state=right`);
    assert.equal(status, 400);
    assert.ok(!page.includes("SECRET"));
    const waiting = server.waitForCode(AbortSignal.timeout(5_000));
    await assert.rejects(waiting, { name: "CallbackError", message });
    server.close();
  }
});

void test("a wait that starts after its signal aborted ends at once", async () => {
  const { server } = await start();
  const waiting = server.waitForCode(AbortSignal.abort());
  await assert.rejects(waiting, { name: "AbortError" });
  server.close();
});

void test("a timeout ends the wait, and closing frees the port while a connection is open", async () => {
  const { server } = await start();
  await assert.rejects(start(server.port), { code: "EADDRINUSE" });
  const open = connect(server.port, "127.0.0.1");
  await once(open, "connect");
  await assert.rejects(server.waitForCode(AbortSignal.timeout(20)), {
    name: "TimeoutError",
  });
  server.close();
  (await start(server.port)).server.close();
  open.destroy();
});
