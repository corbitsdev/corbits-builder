import { describe, expect, test } from "bun:test";
import type { ProjectRead, RunRead } from "@corbits-builder/plugin";
import { fakeProjectRead } from "@corbits-builder/plugin/testing";
import {
  APP_KIND,
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
} from "@corbits-builder/publish-contract";
import { PUBLISH_ASKED, PUBLISH_GROUP } from "../go-ahead.ts";
import { changesAt, publishState } from "./state.ts";

const NOW = Date.parse("2026-11-26T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const PLAN = "publish-to-host";

const RELEASE = {
  target: "host",
  url: "https://example.test",
  version: 3,
  at: ago(60 * 60_000),
};

const run = (
  action: string,
  status: RunRead["status"],
  startedAt: string,
  endedAt?: string,
): RunRead => ({ plugin: "host", action, status, startedAt, endedAt });

const settled = (
  working: boolean,
  settledAt: string | null,
): ProjectRead["coordinator"] =>
  settledAt === null ? { working } : { working, settledAt };

function project(
  input: {
    facts?: readonly string[];
    values?: Record<string, unknown>;
    runs?: readonly RunRead[];
    asking?: ProjectRead["asking"];
    planned?: ProjectRead["planned"];
    working?: boolean;
    // When the coordinator last settled, null if never; by default after the runs here ended and
    // before the presses.
    settledAt?: string | null;
    offered?: boolean;
    now?: number;
    // The saved app's version; by default the one the release records.
    app?: number;
  } = {},
): ProjectRead {
  return fakeProjectRead({
    value: (name) => input.values?.[name] ?? null,
    facts: new Set(input.facts ?? ["app_exists"]),
    planned: input.planned ?? [],
    now: input.now ?? NOW,
    coordinator: settled(
      input.working ?? false,
      input.settledAt === undefined ? ago(30_000) : input.settledAt,
    ),
    runs: input.runs ?? [],
    artifacts: [
      {
        artifactId: "brief-1",
        kind: "brief",
        version: 1,
        filedAt: ago(3 * 60 * 60_000),
      },
      {
        artifactId: "app-1",
        kind: APP_KIND,
        version: input.app ?? RELEASE.version,
        filedAt: ago(2 * 60 * 60_000),
      },
    ],
    asking: input.asking ?? [],
    plans: (group) =>
      group === PUBLISH_GROUP && input.offered !== false
        ? [
            {
              handle: PLAN,
              about: "Publishes the app.",
              groups: [PUBLISH_GROUP],
              plugins: ["host", "publish"],
              takeDown: { plugin: "host", action: "remove" },
            },
          ]
        : [],
  });
}

const stateOf = (read: ProjectRead) => publishState(read)?.state.state;

describe("when the Publish tab shows", () => {
  test("not before an app is filed, nor while there is nowhere to publish it", () => {
    expect(publishState(project({ facts: [] }))).toBeUndefined();
    expect(publishState(project({ offered: false }))).toBeUndefined();
    expect(changesAt(project({ facts: [] }))).toBeUndefined();
  });

  test("an app filed with a publish plan offered can be published", () => {
    expect(publishState(project())).toEqual({
      state: { state: "unpublished" },
      keep: null,
      holding: null,
      takeDown: false,
    });
  });

  test("what is published shows even with nowhere left to publish", () => {
    const shown = publishState(
      project({
        facts: [],
        offered: false,
        values: { [PUBLISH_RELEASE]: RELEASE },
      }),
    );
    expect(shown?.state).toEqual({
      state: "published",
      url: RELEASE.url,
      at: RELEASE.at,
    });
  });
});

describe("publishing", () => {
  test("a press shows the publish under way until the coordinator settles after it", () => {
    const asked = (settledAt: string | null) =>
      project({
        values: { [PUBLISH_ASKED]: { for: "publish", at: ago(10_000) } },
        settledAt,
      });
    expect(stateOf(asked(null))).toBe("publishing");
    expect(stateOf(asked(ago(20_000)))).toBe("publishing");
    expect(stateOf(asked(ago(5_000)))).toBe("unpublished");
    expect(changesAt(asked(null))).toBeUndefined();
  });

  test("a run's end hands off to the coordinator: busy until it settles after the end", () => {
    const open = [{ plan: PLAN, state: "waiting" as const, finished: false }];
    const ended = (
      settledAt: string,
      status: RunRead["status"] = "completed",
    ) =>
      project({
        planned: open,
        settledAt,
        runs: [run("build", status, ago(60_000), ago(10_000))],
      });
    expect(stateOf(ended(ago(30_000)))).toBe("publishing");
    expect(stateOf(ended(ago(30_000), "failed"))).toBe("publishing");
    expect(stateOf(ended(ago(5_000)))).toBe("stalled");
    // A stopped run hands nothing on.
    expect(stateOf(ended(ago(30_000), "cancelled"))).toBe("stalled");
  });

  test("a publishing run at work, or busy with its plan open, is publishing", () => {
    expect(
      stateOf(project({ runs: [run("publish", "running", ago(5_000))] })),
    ).toBe("publishing");
    expect(
      stateOf(
        project({
          working: true,
          planned: [{ plan: PLAN, state: "waiting", finished: false }],
        }),
      ),
    ).toBe("publishing");
  });

  test("a screen of a publish plan's plugin asking the person needs them", () => {
    expect(
      stateOf(project({ asking: [{ plugin: "publish", action: "confirm" }] })),
    ).toBe("needsYou");
  });

  test("an open plan with nothing at work and nothing asked is paused", () => {
    const shown = publishState(
      project({ planned: [{ plan: PLAN, state: "waiting", finished: false }] }),
    );
    expect(shown?.state.state).toBe("stalled");
  });

  test("a publish run that failed before recording a release failed", () => {
    expect(
      stateOf(
        project({
          runs: [run("publish", "failed", ago(120_000), ago(60_000))],
          planned: [{ plan: PLAN, state: "failed", finished: false }],
        }),
      ),
    ).toBe("failed");
  });

  test("a release the latest publish recorded is published, with a take-down offered", () => {
    const shown = publishState(
      project({
        values: { [PUBLISH_RELEASE]: { ...RELEASE, at: ago(90_000) } },
        runs: [run("publish", "failed", ago(120_000), ago(60_000))],
      }),
    );
    expect(shown?.state.state).toBe("published");
    expect(shown?.takeDown).toBe(true);
  });

  test("a saved app newer than the release has changes to publish, with a take-down offered", () => {
    const shown = publishState(
      project({
        app: RELEASE.version + 1,
        values: { [PUBLISH_RELEASE]: RELEASE },
        runs: [run("publish", "completed", ago(70 * 60_000), ago(60 * 60_000))],
      }),
    );
    expect(shown?.state).toEqual({
      state: "changes",
      url: RELEASE.url,
      at: RELEASE.at,
    });
    expect(shown?.takeDown).toBe(true);
  });

  test("an update attempt that recorded no new release still has changes to publish", () => {
    expect(
      stateOf(
        project({
          app: RELEASE.version + 1,
          values: { [PUBLISH_RELEASE]: RELEASE },
          runs: [
            run("publish", "completed", ago(30 * 60_000), ago(20 * 60_000)),
          ],
        }),
      ),
    ).toBe("changes");
  });
});

describe("taking down", () => {
  test("a press or a take-down run at work is taking it down", () => {
    expect(
      stateOf(
        project({
          values: {
            [PUBLISH_RELEASE]: RELEASE,
            [PUBLISH_ASKED]: { for: "takeDown", at: ago(1_000) },
          },
        }),
      ),
    ).toBe("takingDown");
    expect(
      stateOf(
        project({
          values: { [PUBLISH_RELEASE]: RELEASE },
          runs: [run("remove", "running", ago(5_000))],
        }),
      ),
    ).toBe("takingDown");
  });

  test("the person's go-ahead holds the take-down while the project is busy", () => {
    expect(
      stateOf(
        project({
          working: true,
          values: {
            [PUBLISH_RELEASE]: RELEASE,
            [PUBLISH_TAKE_DOWN]: { target: "host", release: RELEASE.at },
          },
        }),
      ),
    ).toBe("takingDown");
  });

  test("a failed take-down that left the release says so", () => {
    const shown = publishState(
      project({
        values: { [PUBLISH_RELEASE]: RELEASE },
        runs: [run("remove", "failed", ago(120_000), ago(60_000))],
      }),
    );
    expect(shown?.state).toEqual({ state: "takeDownFailed", released: true });
    expect(shown?.takeDown).toBe(false);
  });

  test("a completed take-down leaves the app unpublished", () => {
    expect(
      stateOf(
        project({
          runs: [run("remove", "completed", ago(120_000), ago(60_000))],
          planned: [{ plan: PLAN, state: "waiting", finished: false }],
        }),
      ),
    ).toBe("unpublished");
  });
});

describe("over the state", () => {
  test("a holding shows, and its target can be taken down", () => {
    const holding = {
      target: "host",
      place: "my-app",
      since: ago(30 * 60_000),
    };
    const shown = publishState(
      project({ values: { [PUBLISH_HOLDING]: holding } }),
    );
    expect(shown?.holding).toEqual(holding);
    expect(shown?.takeDown).toBe(true);
  });

  test("a keep link ticks down, then passes, and offers no take-down", () => {
    const ticking = project({
      values: {
        [PUBLISH_RELEASE]: RELEASE,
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
    expect(publishState(ticking)?.takeDown).toBe(false);
    expect(changesAt(ticking)).toBe(NOW + 5_001);

    const expired = project({
      values: {
        [PUBLISH_KEEP]: {
          place: "temp-host",
          link: "https://keep.example.test",
          until: ago(1_000),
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
