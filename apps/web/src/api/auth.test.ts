import { afterEach, expect, test } from "bun:test";
import { getHubSession } from "./auth.ts";
import { ApiFailure } from "./types.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function answer(body: string) {
  globalThis.fetch = Object.assign(async () => new Response(body), {
    preconnect: realFetch.preconnect,
  });
}

async function expectUnreadableSession(): Promise<void> {
  try {
    await getHubSession();
    expect.unreachable("expected getHubSession to reject");
  } catch (error) {
    expect(error).toBeInstanceOf(ApiFailure);
    if (error instanceof ApiFailure) {
      expect(error.detail.code).toBe("session_unreadable");
    }
  }
}

test("only better-auth's null means signed out; an unreadable session is an error", async () => {
  answer("null");
  expect(await getHubSession()).toBeNull();
  answer("<html>proxy</html>");
  await expectUnreadableSession();
  answer(JSON.stringify({ user: { id: "u1" } }));
  await expectUnreadableSession();
});
