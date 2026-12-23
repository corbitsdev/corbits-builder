import { describe, expect, test } from "bun:test";
import type { ProjectRead, RunRead, WorkOrigin } from "@corbits-builder/plugin";
import { fakeProjectRead } from "@corbits-builder/plugin/testing";
import {
  APP_KIND,
  PUBLISH_GO_AHEAD,
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
} from "@corbits-builder/publish-contract";
import gone from "../gone/definition.ts";
import { PUBLISH_ASKED, PUBLISH_GROUP, PUBLISH_PLAN } from "../go-ahead.ts";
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

function project(
  input: {
    facts?: readonly string[];
    values?: Record<string, unknown>;
    runs?: readonly RunRead[];
    asking?: ProjectRead["asking"];
    planned?: ProjectRead["planned"];
    working?: boolean;
    on?: readonly WorkOrigin[];
    offered?: boolean;
    target?: string;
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
    coordinator: {
      working: input.working ?? false,
      on: input.on ?? [],
    },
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
    plans: (group) => {
      const target = input.target ?? "host";
      return group === PUBLISH_GROUP && input.offered !== false
        ? [
            {
              handle: PLAN,
              about: "Publishes the app.",
              groups: [PUBLISH_GROUP],
              plugins: [target, "publish"],
              takeDown: {
                plugin: target,
                action: "remove",
                removes: {
                  title: "Take down",
                  what: "The app stops answering.",
                  entered: "Entries stay.",
                },
              },
            },
          ]
        : [];
    },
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
      unfinished: false,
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

describe("a publish that was agreed and never recorded", () => {
  const GO_AHEAD = { plan: PLAN, at: ago(60_000) };

  test("shows once nothing is under way, even with nowhere left to publish", () => {
    const values = { [PUBLISH_GO_AHEAD]: GO_AHEAD };
    expect(publishState(project({ values }))?.unfinished).toBe(true);
    expect(
      publishState(project({ values, facts: [], offered: false }))?.unfinished,
    ).toBe(true);
    expect(
      publishState(
        project({ values, runs: [run("publish", "running", ago(5_000))] }),
      )?.unfinished,
    ).toBe(false);
  });

  test("saying nothing is left of it ends the go-ahead", () => {
    const read = project({ values: { [PUBLISH_GO_AHEAD]: GO_AHEAD } });
    expect(gone.run(read, { what: "unfinished" }).saves).toEqual([
      { name: PUBLISH_GO_AHEAD, value: null },
    ]);
  });
});

describe("publishing", () => {
  test("an active publish ask origin shows publishing until cleared", () => {
    const active = project({
      working: true,
      on: [{ plugin: "publish", action: "ask" }],
      values: { [PUBLISH_ASKED]: { for: "publish", at: ago(5_000) } },
    });
    expect(stateOf(active)).toBe("publishing");
    expect(changesAt(active)).toBeUndefined();

    const idle = project({
      working: false,
      on: [],
      values: { [PUBLISH_ASKED]: { for: "publish", at: ago(5_000) } },
    });
    expect(stateOf(idle)).toBe("unpublished");
  });

  test("pressing publish again or re-confirming v1 shows publishing while a prior release exists", () => {
    const completedRun = run("publish", "completed", ago(120_000), ago(60_000));
    const priorRelease = { ...RELEASE, at: ago(90_000) };

    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "publish", action: "ask" }],
          values: {
            [PUBLISH_PLAN]: PLAN,
            [PUBLISH_RELEASE]: priorRelease,
            [PUBLISH_ASKED]: { for: "publish", at: ago(5_000) },
          },
          runs: [completedRun],
        }),
      ),
    ).toBe("publishing");

    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "publish", action: "confirm" }],
          values: {
            [PUBLISH_PLAN]: PLAN,
            [PUBLISH_RELEASE]: priorRelease,
          },
          runs: [completedRun],
        }),
      ),
    ).toBe("publishing");
  });

  test("an active publish screen or deploy report origin holds publishing without an open plan", () => {
    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "publish", action: "choose" }],
        }),
      ),
    ).toBe("publishing");
    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "host", action: "publish" }],
          runs: [run("publish", "completed", ago(60_000), ago(10_000))],
        }),
      ),
    ).toBe("publishing");
  });

  test("an unrelated working turn does not claim publishing even when a publish plan is open", () => {
    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "coder", action: "change" }],
          planned: [{ plan: PLAN, state: "waiting", finished: false }],
        }),
      ),
    ).toBe("stalled");
    expect(
      stateOf(
        project({
          working: true,
          on: [],
          runs: [run("publish", "failed", ago(120_000), ago(60_000))],
          planned: [{ plan: PLAN, state: "failed", finished: false }],
        }),
      ),
    ).toBe("failed");
  });

  test("a mid-publish cross-plugin step carrying an inherited publish origin stays publishing", () => {
    expect(
      stateOf(
        project({
          working: false,
          on: [
            { plugin: "publish", action: "ask" },
            { plugin: "coder", action: "change" },
          ],
          values: { [PUBLISH_ASKED]: { for: "publish", at: ago(5_000) } },
        }),
      ),
    ).toBe("publishing");
  });

  test("a publishing run at work is publishing", () => {
    expect(
      stateOf(project({ runs: [run("publish", "running", ago(5_000))] })),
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

  test("a publish run that failed before recording a release failed once idle", () => {
    expect(
      stateOf(
        project({
          runs: [run("publish", "failed", ago(120_000), ago(60_000))],
          planned: [{ plan: PLAN, state: "failed", finished: false }],
        }),
      ),
    ).toBe("failed");
  });

  test("a release the latest publish recorded is published even while the report turn wraps up", () => {
    const shown = publishState(
      project({
        working: true,
        on: [
          { plugin: "publish", action: "ask" },
          { plugin: "publish", action: "confirm" },
          { plugin: "host", action: "publish" },
        ],
        values: {
          [PUBLISH_PLAN]: PLAN,
          [PUBLISH_RELEASE]: { ...RELEASE, at: ago(90_000) },
          [PUBLISH_ASKED]: { for: "publish", at: ago(120_000) },
        },
        runs: [run("publish", "completed", ago(120_000), ago(60_000))],
      }),
    );
    expect(shown?.state.state).toBe("published");
    expect(shown?.takeDown).toBe(true);
  });

  test("stale deploy-report origin does not hide take-down or force publishing after a newer app version is saved", () => {
    const completedRun = run("publish", "completed", ago(120_000), ago(60_000));
    const release = { ...RELEASE, at: ago(90_000) };
    const staleReport = publishState(
      project({
        app: RELEASE.version + 1,
        working: true,
        on: [
          { plugin: "publish", action: "ask" },
          { plugin: "publish", action: "confirm" },
          { plugin: "host", action: "publish" },
        ],
        values: {
          [PUBLISH_PLAN]: PLAN,
          [PUBLISH_RELEASE]: release,
          [PUBLISH_ASKED]: { for: "publish", at: ago(120_000) },
        },
        runs: [completedRun],
      }),
    );
    expect(staleReport?.state).toEqual({
      state: "changes",
      url: release.url,
      at: release.at,
    });
    expect(staleReport?.takeDown).toBe(true);

    const freshPressDuringStaleReport = publishState(
      project({
        app: RELEASE.version + 1,
        working: true,
        on: [
          { plugin: "publish", action: "ask" },
          { plugin: "publish", action: "confirm" },
          { plugin: "host", action: "publish" },
        ],
        values: {
          [PUBLISH_PLAN]: PLAN,
          [PUBLISH_RELEASE]: release,
          [PUBLISH_ASKED]: { for: "publish", at: ago(5_000) },
        },
        runs: [completedRun],
      }),
    );
    expect(freshPressDuringStaleReport?.state.state).toBe("publishing");
    expect(freshPressDuringStaleReport?.takeDown).toBe(false);

    const freshPublish = publishState(
      project({
        app: RELEASE.version + 1,
        working: true,
        on: [{ plugin: "publish", action: "ask" }],
        values: {
          [PUBLISH_PLAN]: PLAN,
          [PUBLISH_RELEASE]: release,
          [PUBLISH_ASKED]: { for: "publish", at: ago(5_000) },
        },
        runs: [completedRun],
      }),
    );
    expect(freshPublish?.state.state).toBe("publishing");
    expect(freshPublish?.takeDown).toBe(false);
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

  test("an update attempt that recorded no new release still has changes to publish once idle", () => {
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
  test("a take-down ask origin or running take-down run is taking it down", () => {
    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "publish", action: "ask" }],
          values: {
            [PUBLISH_RELEASE]: RELEASE,
            [PUBLISH_ASKED]: { for: "takeDown", at: ago(5_000) },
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

  test("a take-down screen origin holds takingDown only while the go-ahead stands", () => {
    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "publish", action: "take-down" }],
          values: {
            [PUBLISH_RELEASE]: RELEASE,
            [PUBLISH_TAKE_DOWN]: [{ target: "host", release: RELEASE.at }],
          },
        }),
      ),
    ).toBe("takingDown");

    // Choosing "Keep it" clears publish.take-down and publish.asked -> back to published immediately.
    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "publish", action: "take-down" }],
          values: {
            [PUBLISH_RELEASE]: RELEASE,
            [PUBLISH_TAKE_DOWN]: null,
            [PUBLISH_ASKED]: null,
          },
        }),
      ),
    ).toBe("published");
  });

  test("a failed take-down that left the release says so once idle", () => {
    const shown = publishState(
      project({
        values: { [PUBLISH_RELEASE]: RELEASE },
        runs: [run("remove", "failed", ago(120_000), ago(60_000))],
      }),
    );
    expect(shown?.state).toEqual({ state: "takeDownFailed", released: true });
    expect(shown?.takeDown).toBe(false);
  });

  test("starting a new publish after a failed take-down shows publishing instead of takeDownFailed", () => {
    const failedRemove = run("remove", "failed", ago(120_000), ago(60_000));
    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "publish", action: "ask" }],
          values: {
            [PUBLISH_RELEASE]: RELEASE,
            [PUBLISH_ASKED]: { for: "publish", at: ago(5_000) },
          },
          runs: [failedRemove],
        }),
      ),
    ).toBe("publishing");
    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "publish", action: "confirm" }],
          values: {
            [PUBLISH_RELEASE]: RELEASE,
          },
          runs: [failedRemove],
        }),
      ),
    ).toBe("publishing");
    expect(
      stateOf(
        project({
          working: true,
          on: [{ plugin: "publish", action: "ask" }],
          values: {
            [PUBLISH_RELEASE]: RELEASE,
            [PUBLISH_ASKED]: { for: "takeDown", at: ago(5_000) },
          },
          runs: [failedRemove],
        }),
      ),
    ).toBe("takingDown");
  });

  test("a completed take-down that cleared the release leaves the app unpublished even mid-turn", () => {
    expect(
      stateOf(
        project({
          working: true,
          on: [
            { plugin: "publish", action: "ask" },
            { plugin: "host", action: "remove" },
          ],
          values: {
            [PUBLISH_ASKED]: { for: "takeDown", at: ago(120_000) },
          },
          runs: [run("remove", "completed", ago(120_000), ago(60_000))],
          planned: [{ plan: PLAN, state: "waiting", finished: false }],
        }),
      ),
    ).toBe("unpublished");
  });

  test("target credential origins stay takingDown mid-take-down and unpublished during post-removal report", () => {
    const cfRelease = { ...RELEASE, target: "cloudflare" };
    const cfRemove: RunRead = {
      plugin: "cloudflare",
      action: "remove",
      status: "completed",
      startedAt: ago(120_000),
      endedAt: ago(60_000),
    };

    // Mid-take-down credential screen answer with standing go-ahead or takeDown ask stays takingDown.
    expect(
      stateOf(
        project({
          target: "cloudflare",
          working: true,
          on: [{ plugin: "cloudflare", action: "account" }],
          values: {
            [PUBLISH_RELEASE]: cfRelease,
            [PUBLISH_TAKE_DOWN]: [
              { target: "cloudflare", release: cfRelease.at },
            ],
          },
        }),
      ),
    ).toBe("takingDown");
    expect(
      stateOf(
        project({
          target: "cloudflare",
          working: true,
          on: [{ plugin: "cloudflare", action: "account" }],
          values: {
            [PUBLISH_RELEASE]: cfRelease,
            [PUBLISH_ASKED]: { for: "takeDown", at: ago(5_000) },
          },
        }),
      ),
    ).toBe("takingDown");

    // Post-removal report turn carrying inherited cloudflare/account never flashes publishing.
    expect(
      stateOf(
        project({
          target: "cloudflare",
          working: true,
          on: [
            { plugin: "publish", action: "take-down" },
            { plugin: "cloudflare", action: "account" },
            { plugin: "cloudflare", action: "remove" },
          ],
          runs: [cfRemove],
          planned: [{ plan: PLAN, state: "waiting", finished: false }],
        }),
      ),
    ).toBe("unpublished");
    expect(
      stateOf(
        project({
          target: "cloudflare",
          working: true,
          on: [{ plugin: "cloudflare", action: "account" }],
          runs: [cfRemove],
        }),
      ),
    ).toBe("unpublished");

    // A fresh publish ask after removal still transitions to publishing.
    expect(
      stateOf(
        project({
          target: "cloudflare",
          working: true,
          on: [{ plugin: "publish", action: "ask" }],
          values: {
            [PUBLISH_ASKED]: { for: "publish", at: ago(5_000) },
          },
          runs: [cfRemove],
        }),
      ),
    ).toBe("publishing");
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
