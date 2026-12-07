import { expect, test } from "bun:test";
import { CODEX_PROVIDER } from "@corbits/codex-provider";
import { oauthModelProviders } from "./oauth-login.ts";

test("coalesces concurrent Codex OAuth refreshes for the same refresh token into one request", async () => {
  let calls = 0;
  const fetchStub = (async () => {
    calls += 1;
    await Bun.sleep(20);
    return Response.json({
      access_token: "fresh-access",
      refresh_token: "fresh-refresh",
      expires_in: 3600,
    });
  }) as unknown as typeof fetch;

  const providers = oauthModelProviders(fetchStub);
  const refresh = providers[CODEX_PROVIDER]!.refresh!;

  const [first, second] = await Promise.all([
    refresh("same-refresh-token", 1_000),
    refresh("same-refresh-token", 1_000),
  ]);

  expect(calls).toBe(1);
  expect(first).toEqual(second);
  expect(first.access).toBe("fresh-access");

  await refresh("same-refresh-token", 2_000);
  expect(calls).toBe(2);
});
