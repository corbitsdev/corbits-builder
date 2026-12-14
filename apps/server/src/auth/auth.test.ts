import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import * as dbModule from "../db/db.ts";
import { env } from "../db/environment.ts";
import { Store } from "../db/store.ts";
import { isLoopbackHost, mountAuth } from "./auth.ts";
import { consumeLocalBootToken, createServerAuth, localBootTokenValue, SINGLE_USER } from "./better-auth.ts";
import { Router } from "./router.ts";

const TENANT_ID = "ws-auth-test";
const originalSingleUser = env.BUILDER_SINGLE_USER;

beforeAll(() => {
  env.BUILDER_SINGLE_USER = true;
});

afterAll(() => {
  env.BUILDER_SINGLE_USER = originalSingleUser;
});

async function makeIsolatedStore(): Promise<Store> {
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  try {
    const store = await Store.open();
    store.state.workspaces.push({
      id: TENANT_ID,
      name: "Auth Test",
      ownerId: SINGLE_USER.id,
      createdAt: new Date().toISOString(),
    });
    store.save = async () => {};
    store.saveState = async (mutate) => {
      mutate(store.state);
    };
    return store;
  } finally {
    readSpy.mockRestore();
  }
}

describe("boot token and loopback host validation", () => {
  test("consumeLocalBootToken succeeds once and rejects replay", () => {
    const repoRoot = resolve(import.meta.dir, "..", "..", "..", "..");
    const script = [
      'import { consumeLocalBootToken, localBootTokenValue } from "./apps/server/src/auth/better-auth.ts";',
      "const token = localBootTokenValue();",
      "const first = typeof token === 'string' && consumeLocalBootToken(token);",
      "const replay = typeof token === 'string' && consumeLocalBootToken(token);",
      "const malformed = consumeLocalBootToken('not-hex');",
      "process.stdout.write(JSON.stringify({ hasToken: typeof token === 'string', first, replay, malformed }));",
    ].join(" ");
    const result = Bun.spawnSync([process.execPath, "-e", script], {
      cwd: repoRoot,
      env: { BUILDER_SINGLE_USER: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(new TextDecoder().decode(result.stdout)) as {
      hasToken: boolean;
      first: boolean;
      replay: boolean;
      malformed: boolean;
    };
    expect(parsed).toEqual({ hasToken: true, first: true, replay: false, malformed: false });
  });

  test("isLoopbackHost accepts loopback hosts and rejects external hosts", () => {
    expect(isLoopbackHost(new Request("http://localhost:8100/api/auth/get-session"))).toBe(true);
    expect(isLoopbackHost(new Request("http://127.0.0.1:8100/api/auth/get-session"))).toBe(true);
    expect(isLoopbackHost(new Request("http://[::1]:8100/api/auth/get-session"))).toBe(true);
    expect(isLoopbackHost(new Request("http://localhost:8100/", { headers: { host: "evil.example" } }))).toBe(false);
    expect(isLoopbackHost(new Request("http://localhost:8100/", { headers: { host: "localhost.evil.example:8100" } }))).toBe(false);
  });
});

describe("single-user mountAuth lockdown", () => {
  test("blocks same-origin without token, blocks sign-up, accepts valid local_token once, and clears cookie on sign-out", async () => {
    const store = await makeIsolatedStore();
    const auth = createServerAuth(store, {
      baseURL: "http://localhost:8100",
      secret: "0123456789abcdef0123456789abcdef",
      trustedOrigins: ["http://localhost:8100"],
    });
    const router = new Router(store);
    mountAuth(router, store, auth);

    const sameOriginRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/get-session", {
        headers: { host: "localhost:8100", "sec-fetch-site": "same-origin" },
      }),
    );
    expect(sameOriginRes.status).toBe(403);

    const evilHostRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/get-session", { headers: { host: "evil.example" } }),
    );
    expect(evilHostRes.status).toBe(403);

    const signUpRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/sign-up/email", {
        method: "POST",
        headers: { host: "localhost:8100", "content-type": "application/json" },
        body: JSON.stringify({ email: "a@evil.example", password: "password123", name: "Attacker" }),
      }),
    );
    expect(signUpRes.status).toBe(403);

    const token = localBootTokenValue();
    expect(typeof token).toBe("string");
    const bootRes = await router.fetch(
      new Request(`http://localhost:8100/api/auth/get-session?local_token=${String(token)}`, {
        headers: { host: "localhost:8100" },
      }),
    );
    expect(bootRes.status).toBe(200);
    const cookie = bootRes.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("builder_local_session=");
    expect(consumeLocalBootToken(String(token))).toBe(false);

    const replayRes = await router.fetch(
      new Request(`http://localhost:8100/api/auth/get-session?local_token=${String(token)}`, {
        headers: { host: "localhost:8100" },
      }),
    );
    expect(replayRes.status).toBe(403);

    const signOutRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/sign-out", {
        method: "POST",
        headers: { host: "localhost:8100", cookie: cookie.split(";")[0] ?? "" },
      }),
    );
    expect(signOutRes.status).toBe(200);
    const cleared = signOutRes.headers.get("set-cookie") ?? "";
    expect(cleared).toContain("builder_local_session=;");
    expect(cleared).toContain("Max-Age=0");
  });
});
