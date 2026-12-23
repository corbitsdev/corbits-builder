import { expect, test } from "bun:test";
import type { ReadyPlanOffer } from "@corbits-builder/plugin";
import { fakeProjectRead } from "@corbits-builder/plugin/testing";
import {
  PUBLISH_GO_AHEAD,
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
} from "@corbits-builder/publish-contract";
import { PUBLISH_GROUP } from "./go-ahead.ts";
import removal from "./removal.ts";

const NOW = Date.parse("2026-01-04T12:00:00.000Z");
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

const offer = (target: string): ReadyPlanOffer => ({
  handle: `publish-to-${target}`,
  about: "Publishes the app.",
  groups: [PUBLISH_GROUP],
  plugins: ["publish", target],
  takeDown: {
    plugin: target,
    action: "remove",
    removes: {
      title: `Take down from ${target}`,
      what: `The app on ${target} stops answering.`,
      entered: `Entries on ${target} go with it.`,
    },
  },
});
const release = (target: string) => ({
  target,
  url: `https://${target}.test`,
  version: 1,
  at: at(-60),
});
const holding = (target: string) => ({
  target,
  place: "Example Host",
  since: at(-60),
  costs: "$6 a month",
});
const keep = (minutes: number) => ({
  link: "https://keep.test/secret",
  until: at(minutes),
  place: "Cloud",
});
const goAhead = (target: string) => ({
  plan: `publish-to-${target}`,
  at: at(-90),
});
const action = (plugin: string) => ({
  plugin,
  action: "remove",
  title: `Take down from ${plugin}`,
});

/** A project holding values, with plans for two hosts installed. */
const holdingValues = (values: Record<string, unknown>) =>
  fakeProjectRead({
    value: (name) => values[name] ?? null,
    now: NOW,
    plans: () => [offer("host"), offer("other")],
  });

/** The blockers of a project holding values. */
function blockers(values: Record<string, unknown>) {
  const checked = removal.preRemovalCheck(holdingValues(values));
  return checked.safe ? [] : checked.blockers;
}

test("a project that never published is safe", () => {
  expect(removal.preRemovalCheck(fakeProjectRead())).toEqual({ safe: true });
});

test("one take-down covers a target's release and what it holds, and says both", () => {
  expect(
    blockers({
      [PUBLISH_RELEASE]: release("host"),
      [PUBLISH_HOLDING]: holding("host"),
      [PUBLISH_GO_AHEAD]: goAhead("host"),
    }),
  ).toEqual([
    {
      statement:
        "Take down what is published at https://host.test. The app on host stops answering. Example Host stops charging you $6 a month. Entries on host go with it.",
      preRemovalAction: action("host"),
    },
  ]);
});

test("each target with something left is a blocker of its own", () => {
  const found = blockers({
    [PUBLISH_RELEASE]: release("host"),
    [PUBLISH_HOLDING]: holding("other"),
  });
  expect(found.map(({ preRemovalAction }) => preRemovalAction)).toEqual([
    action("host"),
    action("other"),
  ]);
  expect(found[1]?.statement).toStartWith(
    "Take down what is set up at Example Host.",
  );
});

test("an app on a temporary account has no action, until the person kept it", () => {
  const temporary = { ...release("host"), replaceable: false };
  const [before] = blockers({
    [PUBLISH_RELEASE]: temporary,
    [PUBLISH_KEEP]: keep(30),
  });
  expect(before).toEqual({
    statement:
      "The app at https://host.test is on a temporary Cloud account. Cloud removes it at 12:30 GMT+0 on 4 January unless you keep it.",
  });
  const [after] = blockers({
    [PUBLISH_RELEASE]: temporary,
    [PUBLISH_KEEP]: keep(-30),
  });
  expect(after?.statement).toContain(
    "until 11:30 GMT+0 on 4 January. Builder cannot tell whether it was kept",
  );
  expect(after?.preRemovalAction).toBeUndefined();
  const [kept] = blockers({ [PUBLISH_RELEASE]: temporary });
  expect(kept?.preRemovalAction).toEqual(action("host"));
});

test("what a target left is said once its plugin is not installed", () => {
  const found = blockers({ [PUBLISH_RELEASE]: release("gone") });
  expect(found).toHaveLength(1);
  expect(found[0]?.statement).toContain("https://gone.test");
  expect(found[0]?.preRemovalAction).toBeUndefined();
});

test("a publish agreed and never recorded blocks, whatever else is published", () => {
  for (const values of [
    { [PUBLISH_GO_AHEAD]: goAhead("host") },
    { [PUBLISH_GO_AHEAD]: goAhead("gone") },
  ])
    expect(blockers(values)).toEqual([
      { statement: expect.stringContaining("not recorded as finished") },
    ]);
  expect(
    blockers({
      [PUBLISH_RELEASE]: release("host"),
      [PUBLISH_GO_AHEAD]: goAhead("other"),
    }),
  ).toHaveLength(2);
});

test("approving agrees to take down every target, for exactly what is recorded now", () => {
  const approved = removal.approval?.onApprove(
    holdingValues({
      [PUBLISH_RELEASE]: release("host"),
      [PUBLISH_HOLDING]: holding("other"),
      [PUBLISH_GO_AHEAD]: goAhead("other"),
    }),
  );
  expect(approved).toEqual({
    [PUBLISH_TAKE_DOWN]: [
      { target: "host", release: release("host").at },
      { target: "other", holding: holding("other").since },
    ],
    [PUBLISH_GO_AHEAD]: null,
  });
});

test("approving leaves what no take-down reaches, and a publish agreed for elsewhere", () => {
  expect(
    removal.approval?.onApprove(
      holdingValues({
        [PUBLISH_RELEASE]: { ...release("host"), replaceable: false },
        [PUBLISH_KEEP]: keep(30),
        [PUBLISH_HOLDING]: holding("other"),
        [PUBLISH_GO_AHEAD]: goAhead("host"),
      }),
    ),
  ).toEqual({
    [PUBLISH_TAKE_DOWN]: [{ target: "other", holding: holding("other").since }],
  });
});
