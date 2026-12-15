import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as dbModule from "../db/db.ts";
import { env } from "../db/environment.ts";
import { Store } from "../db/store.ts";
import { isLoopbackHost, mountAuth } from "./auth.ts";
import {
  consumeLocalBootToken,
  localBootTokenValue,
  SINGLE_USER,
} from "./local-session.ts";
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

describe("loopback host validation", () => {
  test("isLoopbackHost accepts loopback hosts and rejects external hosts", () => {
    expect(
      isLoopbackHost(new Request("http://localhost:8100/api/auth/get-session")),
    ).toBe(true);
    expect(
      isLoopbackHost(new Request("http://127.0.0.1:8100/api/auth/get-session")),
    ).toBe(true);
    expect(
      isLoopbackHost(new Request("http://[::1]:8100/api/auth/get-session")),
    ).toBe(true);
    expect(
      isLoopbackHost(
        new Request("http://localhost:8100/", {
          headers: { host: "evil.example" },
        }),
      ),
    ).toBe(false);
    expect(
      isLoopbackHost(
        new Request("http://localhost:8100/", {
          headers: { host: "localhost.evil.example:8100" },
        }),
      ),
    ).toBe(false);
  });
});

describe("single-user mountAuth lockdown", () => {
  test("blocks same-origin without token, external host, and sign-up routes", async () => {
    const store = await makeIsolatedStore();
    const router = new Router(store);
    mountAuth(router, store);

    const sameOriginRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/get-session", {
        headers: { host: "localhost:8100", "sec-fetch-site": "same-origin" },
      }),
    );
    expect(sameOriginRes.status).toBe(403);

    const evilHostRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/get-session", {
        headers: { host: "evil.example" },
      }),
    );
    expect(evilHostRes.status).toBe(403);

    const signUpRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/sign-up/email", {
        method: "POST",
        headers: { host: "localhost:8100", "content-type": "application/json" },
        body: JSON.stringify({
          email: "a@evil.example",
          password: "password123",
          name: "Attacker",
        }),
      }),
    );
    expect(signUpRes.status).toBe(403);

    const externalSignOutRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/sign-out", {
        method: "POST",
        headers: { host: "evil.example" },
      }),
    );
    expect(externalSignOutRes.status).toBe(403);

    const protocolMismatchCsrfRes = await router.fetch(
      new Request("https://localhost:8100/api/workspaces", {
        method: "POST",
        headers: { host: "localhost:8100", origin: "http://localhost:8100" },
      }),
    );
    expect(protocolMismatchCsrfRes.status).toBe(403);
  });

  test("router does not mutate or leak Set-Cookie across 404 responses", async () => {
    const router = new Router();
    let call = 0;
    router.useWithHeaders("/api/*", async () => {
      call += 1;
      if (call === 1) {
        const headers = new Headers();
        headers.append("set-cookie", "session=secret-a; Path=/");
        return { headers };
      }
      return undefined;
    });

    const first = await router.fetch(
      new Request("http://localhost:8100/api/missing-1"),
    );
    expect(first.status).toBe(404);
    expect(first.headers.get("set-cookie")).toBeNull();

    const second = await router.fetch(
      new Request("http://localhost:8100/api/missing-2"),
    );
    expect(second.status).toBe(404);
    expect(second.headers.get("set-cookie")).toBeNull();

    const handled = await router.handle(
      new Request("http://localhost:8100/api/missing-3"),
    );
    expect(handled).toBeUndefined();
  });
});

describe("single-user session lifecycle", () => {
  test("exchanges local_token once, ignores forged sign-out, and revokes session on real sign-out", async () => {
    const store = await makeIsolatedStore();
    const router = new Router(store);
    mountAuth(router, store);

    const token = localBootTokenValue();
    expect(typeof token).toBe("string");
    const bootRes = await router.fetch(
      new Request(
        `http://localhost:8100/api/auth/get-session?local_token=${String(token)}`,
        {
          headers: { host: "localhost:8100" },
        },
      ),
    );
    expect(bootRes.status).toBe(200);
    const cookie = bootRes.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("builder_local_session=");
    const sessionCookie = cookie.split(";")[0] ?? "";
    expect(consumeLocalBootToken(String(token))).toBe(false);

    const replayRes = await router.fetch(
      new Request(
        `http://localhost:8100/api/auth/get-session?local_token=${String(token)}`,
        {
          headers: { host: "localhost:8100" },
        },
      ),
    );
    expect(replayRes.status).toBe(403);

    const beforeSignOutRes = await router.fetch(
      new Request("http://localhost:8100/api/workspaces", {
        headers: { host: "localhost:8100", cookie: sessionCookie },
      }),
    );
    expect(beforeSignOutRes.status).toBe(200);

    // Forging a sign-out cookie with the same nonce and a bad signature must not poison the valid session.
    const [, rawValue = ""] = sessionCookie.split("=");
    const [nonce = "", expiresRaw = ""] = rawValue.split(".");
    const forgedCookie = `builder_local_session=${nonce}.${expiresRaw}.${"00".repeat(32)}`;
    const forgedSignOutRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/sign-out", {
        method: "POST",
        headers: { host: "localhost:8100", cookie: forgedCookie },
      }),
    );
    expect(forgedSignOutRes.status).toBe(200);

    const afterForgedSignOutRes = await router.fetch(
      new Request("http://localhost:8100/api/workspaces", {
        headers: { host: "localhost:8100", cookie: sessionCookie },
      }),
    );
    expect(afterForgedSignOutRes.status).toBe(200);

    const signOutRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/sign-out", {
        method: "POST",
        headers: { host: "localhost:8100", cookie: sessionCookie },
      }),
    );
    expect(signOutRes.status).toBe(200);
    const cleared = signOutRes.headers.get("set-cookie") ?? "";
    expect(cleared).toContain("builder_local_session=;");
    expect(cleared).toContain("Max-Age=0");

    const afterSignOutRes = await router.fetch(
      new Request("http://localhost:8100/api/workspaces", {
        headers: { host: "localhost:8100", cookie: sessionCookie },
      }),
    );
    expect(afterSignOutRes.status).toBe(401);
  });
});
