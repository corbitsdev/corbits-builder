import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import * as authModule from "../auth/auth.ts";
import { readJsonBody, Refused, Router } from "../auth/router.ts";
import { probeProvider } from "./settings-records.ts";
import { Settings } from "./settings.ts";

describe("probeProvider SSRF metadata protection", () => {
  let fetchSpy: { mockRestore(): void } | undefined;

  afterEach(() => {
    fetchSpy?.mockRestore();
    fetchSpy = undefined;
  });

  test("blocks IPv4-mapped IPv6 cloud metadata URLs pre-fetch without invoking fetch", async () => {
    const blockedFetch: typeof fetch = Object.assign(
      async (): Promise<Response> => {
        throw new Error("fetch must not be called for blocked metadata hosts");
      },
      { preconnect: globalThis.fetch.preconnect },
    );
    const spy = spyOn(globalThis, "fetch").mockImplementation(blockedFetch);
    fetchSpy = spy;

    const awsMapped = await probeProvider(
      "openai",
      "http://[::ffff:169.254.169.254]/",
      "test-key",
    );
    const alibabaMapped = await probeProvider(
      "openai",
      "http://[::ffff:100.100.100.200]/",
      "test-key",
    );

    expect(awsMapped).toBe("unavailable");
    expect(alibabaMapped).toBe("unavailable");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("readJsonBody media type check", () => {
  test("rejects non-JSON media type containing application/json in a parameter with 415", async () => {
    const req = new Request("http://localhost/test", {
      method: "POST",
      headers: { "content-type": "text/plain; x=application/json" },
      body: JSON.stringify({ ok: true }),
    });
    let caught: unknown;
    try {
      await readJsonBody(req);
    } catch (cause) {
      caught = cause;
    }
    expect(caught).toBeInstanceOf(Refused);
    expect((caught as Refused).status).toBe(415);
  });

  test("accepts application/json with charset parameter", async () => {
    const req = new Request("http://localhost/test", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ ok: true }),
    });
    expect(await readJsonBody(req)).toEqual({ ok: true });
  });
});

describe("the projects folder and the sandbox mode", () => {
  const spies: { mockRestore(): void }[] = [];

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  const DEFAULTS = { root: join(homedir(), "Builder"), isolation: "sandbox" };

  const open = () => {
    spies.push(
      spyOn(authModule, "personOf").mockReturnValue({
        id: "u1",
        name: "U",
        email: "u@e",
      }),
      spyOn(authModule, "requireWorkspaceChange").mockImplementation(() => {}),
    );
    const store = { state: { settings: {} }, save: async () => {} } as never;
    const settings = new Settings(store, {} as never, {} as never, {} as never);
    const router = new Router(store);
    settings.mount(router);
    const base = "http://localhost/api/tenants/ws/settings";
    return {
      settings,
      read: async () => (await router.fetch(new Request(`${base}/me`))).json(),
      save: (scope: string, value: unknown, baseVersion = 0) =>
        router.fetch(
          new Request(`${base}/${scope}/save`, {
            method: "POST",
            body: JSON.stringify({
              fields: { appFolders: { value, baseVersion } },
            }),
          }),
        ),
    };
  };

  test("are the person's to set, read back and clear", async () => {
    const { settings, read, save } = open();
    expect(settings.appFolders("ws", "u1")).toMatchObject(DEFAULTS);
    const value = { root: "/Users/u/code", isolation: "none" };
    expect((await save("me", value)).status).toBe(200);
    expect(await read()).toMatchObject({
      fields: { appFolders: { value, version: 1 } },
    });
    expect(settings.appFolders("ws", "u1")).toMatchObject(value);
    expect(settings.appFolders("ws", "u2")).toMatchObject(DEFAULTS);
    expect((await save("me", null, 1)).status).toBe(200);
    expect(settings.appFolders("ws", "u1")).toMatchObject(DEFAULTS);
  });

  test.each([
    ["the workspace's settings", "tenant", { isolation: "none" }],
    ["a project's settings", "projects/p1", { isolation: "none" }],
    ["a mode that does not exist", "me", { isolation: "docker" }],
  ])("are refused: %s", async (_label, scope, value) => {
    const { settings, save } = open();
    expect((await save(scope, value)).status).toBe(400);
    expect(settings.appFolders("ws", "u1")).toMatchObject(DEFAULTS);
  });
});
