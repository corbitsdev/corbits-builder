import assert from "node:assert/strict";
import { createServer, type OutgoingHttpHeaders } from "node:http";
import { after, before, test } from "node:test";
import { inspect } from "node:util";
import {
  exchangeCode,
  failureOf,
  refreshTokens,
  registerClient,
  type OAuthClient,
} from "./oauth-client.ts";

// Uses node:test so that `bun test` and `node --test` both run it, against a real server because
// the two runtimes differ in how they report a redirect.

const NOW = 1_000_000;
const JSON_TYPE = { "content-type": "application/json" };
const PLAIN_TYPE = { "content-type": "text/plain; charset=utf-8" };
const GRANT_ENDED = '{"error":"invalid_grant"}';
const received: string[] = [];
let answer: [number, string, OutgoingHttpHeaders?] | undefined;
let origin = "";
const provider = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += String(chunk)));
  request.on("end", () => {
    received.push(body);
    if (answer) response.writeHead(answer[0], answer[2]).end(answer[1]);
  });
});

before(async () => {
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  const address = provider.address();
  assert.ok(address !== null && typeof address === "object");
  origin = `http://127.0.0.1:${String(address.port)}`;
});

after(() => {
  provider.close();
  provider.closeAllConnections();
});

function client(tokenTimeoutMs = 5_000): OAuthClient {
  return {
    clientId: "client-1",
    authorizeUrl: `${origin}/authorize`,
    tokenUrl: `${origin}/token`,
    redirectUri: "http://127.0.0.1:1455/callback",
    scopes: ["one"],
    tokenTimeoutMs,
  };
}

const exchange = (timeoutMs?: number) =>
  exchangeCode(client(timeoutMs), "code-1", "verifier-1", NOW);
const register = () =>
  registerClient(`${origin}/register`, {
    name: "Builder",
    redirectUri: "http://127.0.0.1:8100/callback",
    scopes: ["one", "two"],
  });

void test("a code exchange sends the standard form and keeps the provider's own fields", async () => {
  const sent = {
    access_token: "access-1",
    expires_in: 60,
    refresh_token: "refresh-1",
    token_type: "Bearer",
    info: { team: "Team" },
  };
  answer = [200, JSON.stringify(sent), JSON_TYPE];
  assert.deepEqual(await exchange(), {
    access: "access-1",
    refresh: "refresh-1",
    expiresAt: NOW + 60_000,
    answer: sent,
  });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(received.at(-1))), {
    grant_type: "authorization_code",
    client_id: "client-1",
    code: "code-1",
    redirect_uri: "http://127.0.0.1:1455/callback",
    code_verifier: "verifier-1",
  });
});

void test("a bare answer is enough, and a blank refresh token counts as none", async () => {
  for (const extra of ["", ',"refresh_token":" "']) {
    answer = [201, `{"access_token":"access-2"${extra}}`];
    assert.equal("refresh" in (await exchange()), false);
    const renewed = await refreshTokens(client(), "refresh-1", NOW);
    assert.equal(renewed.refresh, "refresh-1");
  }
});

void test("a failure says what went wrong and nothing the provider sent", async () => {
  for (const [status, body, expected, headers] of [
    [200, '{"access_token":"SECRET","token_type":"DPoP"}', "invalid_response"],
    [200, '{"access_token":"SECRET","expires_in":"60"}', "invalid_response"],
    [200, '{"access_token":""}', "invalid_response"],
    [200, "<html>SECRET", "invalid_response"],
    [400, GRANT_ENDED, "invalid_grant", JSON_TYPE],
    [401, GRANT_ENDED, "invalid_grant", { "www-authenticate": "Bearer" }],
    [400, GRANT_ENDED, "invalid_grant", PLAIN_TYPE],
    [400, "invalid_grant", "invalid_grant", PLAIN_TYPE],
    [400, "invalid_grant", "refused", JSON_TYPE],
    [400, "SECRET invalid_grant", "refused", PLAIN_TYPE],
    [503, GRANT_ENDED, "refused"],
    [400, '{"error":"invalid_grant","error_desc', "refused"],
    [400, '{"error":"SECRET","x":{"error":"invalid_grant"}}', "refused"],
    // The connection closes before the promised length arrives.
    [
      401,
      GRANT_ENDED,
      "refused",
      { "content-length": 99, connection: "close" },
    ],
  ] as const) {
    answer = [status, body, headers];
    await assert.rejects(exchange(), (error) => {
      assert.equal(failureOf(error), `status ${String(status)} ${expected}`);
      assert.ok(!inspect(error, { showHidden: true }).includes("SECRET"));
      return true;
    });
  }
});

void test("a redirect is refused and never followed", async () => {
  for (const attempt of [exchange, register]) {
    received.length = 0;
    answer = [302, GRANT_ENDED, { location: "/elsewhere" }];
    await assert.rejects(attempt(), { message: "status 302 refused" });
    assert.equal(received.length, 1);
  }
});

void test("gives up on a provider that never answers", async () => {
  answer = undefined;
  await assert.rejects(exchange(50), { name: "TimeoutError" });
});

void test("registers a public client and refuses an answer without its id", async () => {
  answer = [200, '{"client_id":"new","client_secret":"s"}'];
  assert.equal(await register(), "new");
  assert.deepEqual(JSON.parse(received.at(-1) ?? ""), {
    client_name: "Builder",
    redirect_uris: ["http://127.0.0.1:8100/callback"],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: "one two",
  });
  answer = [201, "{}"];
  await assert.rejects(register(), { code: "invalid_response" });
});
