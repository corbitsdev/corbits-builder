import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readJsonBody, Refused } from "../auth/router.ts";
import { probeProvider } from "./settings-records.ts";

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
