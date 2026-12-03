import { expect, test } from "bun:test";
import { ApprovalRoundList } from "@corbits-builder/schemas/approval-round";
import { startInProcessHub } from "./support/in-process-hub.ts";

test("project approval rounds require a session and are listed without caching", async () => {
  const hub = await startInProcessHub();
  try {
    const { path } = await hub.seedProject("Approval rounds");
    const url = `${path}/approval-rounds`;
    await expect(hub.call("GET", url, undefined, {})).rejects.toThrow(
      "HTTP 401",
    );

    const response = await hub.call("GET", url);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { rounds } = ApprovalRoundList.assert(await response.json());
    expect(rounds).toEqual([]);
  } finally {
    await hub.close();
  }
});
