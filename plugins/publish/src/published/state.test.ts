import { describe, expect, test } from "bun:test";
import type { ProjectRead } from "@corbits-builder/plugin";
import {
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
} from "@corbits-builder/publish-contract";
import { changesAt, publishState } from "./state.ts";

const NOW = Date.parse("2026-11-26T12:00:00.000Z");

function project(input: {
  values?: Record<string, unknown>;
  now?: number;
}): ProjectRead {
  return {
    value: (name) => input.values?.[name] ?? null,
    setting: () => undefined,
    facts: new Set(),
    plan: [],
    planned: [],
    now: input.now ?? NOW,
    app: { version: "abc1234" },
    coordinator: { working: false, since: undefined },
    runs: [],
    asking: [],
    plans: () => [],
  };
}

describe("publish state", () => {
  test("returns undefined while nothing is published, held, or waiting to be kept", () => {
    expect(publishState(project({}))).toBeUndefined();
    expect(changesAt(project({}))).toBeUndefined();
  });

  test("reports release, holding, and ticking or expired keep notices", () => {
    const released = publishState(
      project({
        values: {
          [PUBLISH_RELEASE]: {
            target: "host",
            url: "https://example.test",
            version: "abc1234",
            at: "2026-11-26T11:00:00.000Z",
          },
          [PUBLISH_HOLDING]: {
            target: "host",
            place: "my-app",
            since: "2026-11-26T10:30:00.000Z",
          },
        },
      }),
    );
    expect(released).toEqual({
      release: { url: "https://example.test", at: "2026-11-26T11:00:00.000Z" },
      keep: null,
      holding: {
        target: "host",
        place: "my-app",
        since: "2026-11-26T10:30:00.000Z",
      },
    });

    const ticking = project({
      values: {
        [PUBLISH_KEEP]: {
          place: "temp-host",
          link: "https://keep.example.test",
          until: new Date(NOW + 125_000).toISOString(),
        },
      },
    });
    expect(publishState(ticking)?.keep).toEqual({
      link: "https://keep.example.test",
      place: "temp-host",
      passed: false,
      minutesLeft: 2,
    });
    expect(changesAt(ticking)).toBe(NOW + 5_001);

    const expired = project({
      values: {
        [PUBLISH_KEEP]: {
          place: "temp-host",
          link: "https://keep.example.test",
          until: new Date(NOW - 1_000).toISOString(),
        },
      },
    });
    expect(publishState(expired)?.keep).toEqual({
      place: "temp-host",
      passed: true,
    });
    expect(changesAt(expired)).toBeUndefined();
  });
});
