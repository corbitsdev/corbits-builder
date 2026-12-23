import { describe, expect, test } from "bun:test";
import published from "./definition.ts";
import type { Publishing } from "./state.ts";

const URL = "https://example.test";
const AT = "2026-11-26T11:00:00.000Z";

const statusOf = (
  state: Publishing["state"],
  keep: Publishing["keep"] = null,
) =>
  published.status?.({
    state,
    keep,
    holding: null,
    takeDown: true,
    unfinished: false,
  });

describe("the Publish tab's status", () => {
  test("each state shows how much it asks of the person", () => {
    expect(statusOf({ state: "published", url: URL, at: AT })?.tone).toBe(
      "success",
    );
    expect(statusOf({ state: "changes", url: URL, at: AT })?.tone).toBe(
      "warning",
    );
    expect(statusOf({ state: "stalled" })?.tone).toBe("needs_you");
    expect(statusOf({ state: "failed" })?.tone).toBe("failed");
    expect(statusOf({ state: "takeDownFailed", released: true })?.tone).toBe(
      "failed",
    );
  });

  test("a keep link needs the person whatever the state, keeping the state's icon", () => {
    const changes = statusOf({ state: "changes", url: URL, at: AT });
    const keeping = statusOf(
      { state: "changes", url: URL, at: AT },
      { place: "Cloudflare", passed: false, minutesLeft: 10 },
    );
    expect(keeping?.tone).toBe("needs_you");
    expect(keeping?.icon).toBe(changes?.icon);
    expect(keeping?.label).not.toBe(changes?.label);
  });

  test("a passed keep link asks the person to check a published app", () => {
    const checking = statusOf(
      { state: "published", url: URL, at: AT },
      { place: "Cloudflare", passed: true },
    );
    expect(checking?.tone).toBe("needs_you");
  });
});
