import { describe, expect, test } from "bun:test";
import { wording } from "../../../config.ts";
import { fileLabel } from "../agent-activity.ts";
import { ago, setupProgressLine } from "./setup-progress.ts";

const SETUP = wording.liveApp.setup;

const AGO_CASES: readonly { name: string; ms: number; expected: string }[] = [
  { name: "zero ms is just now", ms: 0, expected: SETUP.justNow },
  {
    name: "under five seconds is just now",
    ms: 4_999,
    expected: SETUP.justNow,
  },
  {
    name: "five seconds switches to seconds",
    ms: 5_000,
    expected: SETUP.secondsAgo(5),
  },
  {
    name: "under two minutes stays in seconds",
    ms: 119_999,
    expected: SETUP.secondsAgo(119),
  },
  {
    name: "two minutes switches to minutes",
    ms: 120_000,
    expected: SETUP.minutesAgo(2),
  },
  {
    name: "larger durations floor to whole minutes",
    ms: 200_000,
    expected: SETUP.minutesAgo(3),
  },
];

const PROGRESS = {
  turns: 3,
  recent: ["write_file client/src/pages/routines.tsx"],
  filesWritten: 12,
  files: ["client/src/api.ts", "client/src/pages/routines.tsx"],
  lastActivityAt: "2026-11-02T02:23:22.000Z",
};

describe("ago", () => {
  test.each(AGO_CASES)("$name", ({ ms, expected }) => {
    expect(ago(ms)).toBe(expected);
  });
});

describe("setupProgressLine", () => {
  test("returns undefined without progress", () => {
    expect(setupProgressLine(undefined, 45_000)).toBeUndefined();
  });

  test("uses nothingYet before any file is written", () => {
    expect(
      setupProgressLine({ ...PROGRESS, filesWritten: 0, files: [] }, 45_000),
    ).toBe(SETUP.nothingYet(ago(45_000)));
  });

  test("uses progress with count, last file label, and quiet time", () => {
    expect(setupProgressLine(PROGRESS, 20_000)).toBe(
      SETUP.progress(
        12,
        fileLabel("client/src/pages/routines.tsx"),
        ago(20_000),
      ),
    );
  });
});
