// Where publishing the project's app stands, worked out from the project as a surface reads it.
import {
  parsed,
  type ProjectRead,
  type ReadyPlanOffer,
  type RunRead,
  type WorkOrigin,
} from "@corbits-builder/plugin";
import {
  APP_KIND,
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
  PublishHolding,
  PublishKeep,
  PublishRelease,
  PublishTakeDowns,
  recordedFor,
  takeDownStands,
} from "@corbits-builder/publish-contract";
import { type } from "arktype";
import {
  PUBLISH_ASKED,
  PUBLISH_GROUP,
  PUBLISH_PLAN,
  PublishAsked,
  unfinishedPublish,
} from "../go-ahead.ts";

// The fact Builder works out once the project has a saved app.
const APP_FILED = "app_exists";

/** Where publishing stands, with what each state shows. */
export type PublishState =
  | { state: "unpublished" }
  /**
   * A publish is under way. Either a run is at work on it, or active work carries a publish
   * origin (for example pressing Publish, answering a publish screen, a mid-publish app change,
   * or the coordinator handling a deploy report).
   */
  | { state: "publishing" }
  /** A publish was started and has work ahead, but nothing is at work and nothing is asked. */
  | { state: "stalled" }
  /** A screen of a publish plan's plugin asks the person something that publishing waits on. */
  | { state: "needsYou" }
  /** A release of the saved app is recorded; nothing asks the target whether it still serves it. */
  | { state: "published"; url: string; at: string }
  /** The saved app changed since the recorded release went out. */
  | { state: "changes"; url: string; at: string }
  | { state: "failed" }
  /** A run of a publish plan's take-down action is at work, or active work carries a take-down origin. */
  | { state: "takingDown" }
  /**
   * The latest take-down failed, and what it was meant to remove is still recorded. released: what
   * is left includes the release. The person may have removed it at the target themselves, for
   * example by cancelling the server, and then no take-down can reach it.
   */
  | { state: "takeDownFailed"; released: boolean };

/**
 * Status of an app that a target put on a temporary account at place. passed: the deadline went
 * by, and the records cannot tell whether the person kept the app or it was removed. The server
 * omits private values from read-only callers so only authorized callers receive link.
 */
export type PublishKeepNotice = { link?: string; place: string } & (
  | { passed: false; minutesLeft: number }
  | { passed: true }
);

/**
 * Where publishing stands, the keep link and the holding shown over it while each is recorded, and
 * whether the person can ask to take down what is published or held. unfinished: a publish they agreed
 * to was never recorded, so something may be online that these records do not show.
 */
export type Publishing = {
  state: PublishState;
  keep: PublishKeepNotice | null;
  holding: PublishHolding | null;
  takeDown: boolean;
  unfinished: boolean;
};

// The states that offer a take-down. None does while work is under way or the person is asked
// something, and a failed take-down has its own way to try again.
const OFFERS_TAKE_DOWN = new Set<PublishState["state"]>([
  "published",
  "changes",
  "failed",
  "stalled",
  "unpublished",
]);

// The states in which a publish or a take-down has not come to its end yet.
const UNDER_WAY = new Set<PublishState["state"]>([
  "publishing",
  "needsYou",
  "takingDown",
]);

const NonEmptyString = type("string > 0");
const PUBLISH_PLUGIN = "publish";
const NON_PUBLISH_ACTIONS = new Set(["take-down", "kept", "gone"]);

const atWork = (run: RunRead) => run.status === "running";

const endOf = (run: RunRead) => Date.parse(run.endedAt ?? run.startedAt);

// What publishing turns on, from the project as a surface reads it.
type Records = {
  project: ProjectRead;
  // The offered publish plans, their handles, and their take-down actions.
  offered: readonly ReadyPlanOffer[];
  plans: readonly string[];
  takeDowns: readonly { plugin: string; action: string }[];
  // The plugins the publish plans name, which is every target, and their runs.
  targets: ReadonlySet<string>;
  runs: readonly RunRead[];
  release: PublishRelease | undefined;
  holding: PublishHolding | undefined;
  keep: PublishKeep | undefined;
  asked: PublishAsked | undefined;
  chosenPlan: string | undefined;
  // The targets whose go-ahead to take down still applies: their removal is not done.
  takeDownAsked: readonly string[];
  unfinished: boolean;
};

/**
 * What publishing turns on; undefined while the tab has nothing to show. The tab shows once there
 * is an app filed after its checks and somewhere to publish it, and whenever something is
 * published, held, waiting to be kept or left unfinished, whatever else is true.
 */
function recordsOf(project: ProjectRead): Records | undefined {
  const offered = project.plans(PUBLISH_GROUP);
  const release = parsed(PublishRelease(project.value(PUBLISH_RELEASE)));
  const holding = parsed(PublishHolding(project.value(PUBLISH_HOLDING)));
  const keep = parsed(PublishKeep(project.value(PUBLISH_KEEP)));
  const unfinished = unfinishedPublish(project);
  const publishable = project.facts.has(APP_FILED) && offered.length > 0;
  if (
    !publishable &&
    release === undefined &&
    holding === undefined &&
    keep === undefined &&
    !unfinished
  )
    return undefined;
  const takeDowns = offered.flatMap(({ takeDown }) =>
    takeDown === undefined ? [] : [takeDown],
  );
  const targets = new Set([
    ...offered.flatMap(({ plugins }) => plugins),
    ...takeDowns.map(({ plugin }) => plugin),
  ]);
  const askedTakeDowns =
    parsed(PublishTakeDowns(project.value(PUBLISH_TAKE_DOWN))) ?? [];
  return {
    project,
    offered,
    plans: offered.map(({ handle }) => handle),
    takeDowns,
    targets,
    runs: project.runs.filter((run) => targets.has(run.plugin)),
    release,
    holding,
    keep,
    asked: parsed(PublishAsked(project.value(PUBLISH_ASKED))),
    chosenPlan: parsed(NonEmptyString(project.value(PUBLISH_PLAN))),
    takeDownAsked: askedTakeDowns.flatMap(({ target }) =>
      takeDownStands(askedTakeDowns, target, release, holding) ? [target] : [],
    ),
    unfinished,
  };
}

/**
 * Where publishing stands; undefined while the tab has nothing to show. The keep link and the
 * holding are not states: each shows over whichever state applies while it is recorded, because a
 * person who misses the keep link's deadline loses their app, and a holding costs money whatever
 * else is true. When both a release and a holding are recorded, a take-down is offered for the
 * holding's target, because the holding is what the person pays for. A keep link with nothing held
 * means the app is not the person's yet and no take-down can reach it, so none is offered then.
 */
export function publishState(project: ProjectRead): Publishing | undefined {
  const records = recordsOf(project);
  if (records === undefined) return undefined;
  const { release, holding } = records;
  const state = standing(records);
  const keep =
    records.keep === undefined ? null : keepNotice(records.keep, project.now);
  const target = holding?.target ?? release?.target;
  return {
    state,
    keep,
    holding: holding ?? null,
    takeDown:
      (holding !== undefined || keep === null) &&
      OFFERS_TAKE_DOWN.has(state.state) &&
      records.takeDowns.some(({ plugin }) => plugin === target),
    unfinished: records.unfinished && !UNDER_WAY.has(state.state),
  };
}

// Whether an action pair is one a publish plan takes down with.
const removes = (
  records: Records,
  origin: { plugin: string; action: string },
) =>
  records.takeDowns.some(
    ({ plugin, action }) =>
      plugin === origin.plugin && action === origin.action,
  );

// Whether target still has a release or a holding recorded that a take-down of it would remove.
const stillRecorded = ({ release, holding }: Records, target: string) =>
  Object.keys(recordedFor(target, release, holding)).length > 0;

// The publishing run started last, which says how the latest publish or take-down went.
const latestOf = (runs: readonly RunRead[]): RunRead | undefined =>
  [...runs].sort(
    (left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt),
  )[0];

const askedToTakeDown = ({ takeDownAsked }: Records) =>
  takeDownAsked.length > 0;

const isExplicitPublishOrigin = (records: Records, origin: WorkOrigin) =>
  origin.plugin === PUBLISH_PLUGIN &&
  (origin.action === "ask"
    ? records.asked?.for === "publish"
    : !NON_PUBLISH_ACTIONS.has(origin.action));

const isTargetOrigin = (records: Records, origin: WorkOrigin) =>
  origin.plugin !== PUBLISH_PLUGIN &&
  records.targets.has(origin.plugin) &&
  !removes(records, origin);

const takingDownNow = (records: Records) =>
  askedToTakeDown(records) ||
  (records.asked?.for === "takeDown" &&
    (records.release !== undefined || records.holding !== undefined));

// Whether an active work origin belongs to an in-progress take-down.
const isTakeDownOrigin = (
  records: Records,
  origin: WorkOrigin,
  explicitPublish: boolean,
) => {
  if (origin.plugin === PUBLISH_PLUGIN && origin.action === "ask") {
    return (
      records.asked?.for === "takeDown" &&
      (records.release !== undefined || records.holding !== undefined)
    );
  }
  if (origin.plugin === PUBLISH_PLUGIN && origin.action === "take-down")
    return askedToTakeDown(records);
  if (removes(records, origin)) return stillRecorded(records, origin.plugin);
  return (
    !explicitPublish &&
    isTargetOrigin(records, origin) &&
    takingDownNow(records)
  );
};

// A completed take-down leaves the publish plan unfinished while the coordinator is still telling
// the person. None of that is a publish.
const tookDown = (records: Records, latest: RunRead) =>
  removes(records, latest) &&
  latest.status === "completed" &&
  (records.release === undefined ||
    Date.parse(records.release.at) <= endOf(latest));

// The saved app is at another version than the release. Only a publish that records a new release
// catches it up, so an attempt that recorded none leaves it behind.
function isBehind(records: Records, release: PublishRelease) {
  const app = records.project.artifacts.findLast(
    ({ kind }) => kind === APP_KIND,
  );
  return app !== undefined && app.version !== release.version;
}

// What a recorded release shows: published, or changes to publish once the saved app moved on.
const released = (records: Records, release: PublishRelease): PublishState => ({
  state: isBehind(records, release) ? "changes" : "published",
  url: release.url,
  at: release.at,
});

const wrappingUpDeploy = (
  records: Records,
  latest: RunRead | undefined,
  active: readonly WorkOrigin[],
  wentOut: boolean,
) => {
  const { release } = records;
  if (!wentOut || release === undefined || latest === undefined) return false;
  const sameTarget =
    records.chosenPlan === undefined ||
    records.offered.some(
      (offer) =>
        offer.handle === records.chosenPlan &&
        offer.plugins.includes(release.target),
    );
  const freshPublishAsk =
    records.asked?.for === "publish" &&
    Date.parse(records.asked.at) > Date.parse(release.at);
  return (
    sameTarget &&
    !freshPublishAsk &&
    active.some(
      (origin) =>
        origin.plugin === latest.plugin && origin.action === latest.action,
    )
  );
};

const wrappingUpTakeDown = (
  records: Records,
  latest: RunRead | undefined,
  latestRemoves: boolean,
  active: readonly WorkOrigin[],
) => {
  if (
    records.asked?.for === "takeDown" ||
    askedToTakeDown(records) ||
    active.some((origin) => removes(records, origin))
  )
    return true;
  if (latest === undefined || !latestRemoves) return false;
  const freshPublishAsk =
    records.asked?.for === "publish" &&
    Date.parse(records.asked.at) > endOf(latest);
  return !freshPublishAsk && !stillRecorded(records, latest.plugin);
};

function standing(records: Records): PublishState {
  const { project, release } = records;
  const active = project.coordinator.on;
  if (project.asking.some(({ plugin }) => records.targets.has(plugin)))
    return { state: "needsYou" };
  const explicitPublish = active.some((origin) =>
    isExplicitPublishOrigin(records, origin),
  );
  const running = records.runs.filter(atWork);
  if (
    running.some((run) => removes(records, run)) ||
    active.some((origin) => isTakeDownOrigin(records, origin, explicitPublish))
  )
    return { state: "takingDown" };
  if (running.length > 0) return { state: "publishing" };
  const latest = latestOf(records.runs);
  const latestRemoves = latest !== undefined && removes(records, latest);
  const done = latest !== undefined && tookDown(records, latest);
  // The latest publish recorded the release, even if it stopped after: it may have stopped at an
  // address slow to start answering, before its check ran.
  const wentOut =
    release !== undefined &&
    latest !== undefined &&
    !latestRemoves &&
    Date.parse(release.at) >= Date.parse(latest.startedAt);
  if (
    release !== undefined &&
    wrappingUpDeploy(records, latest, active, wentOut)
  )
    return released(records, release);
  if (
    explicitPublish ||
    (!wrappingUpTakeDown(records, latest, latestRemoves, active) &&
      active.some((origin) => isTargetOrigin(records, origin)))
  )
    return { state: "publishing" };
  if (
    latest !== undefined &&
    latestRemoves &&
    latest.status === "failed" &&
    stillRecorded(records, latest.plugin)
  )
    return {
      state: "takeDownFailed",
      released: release?.target === latest.plugin,
    };
  if (wentOut) return released(records, release);
  if (latest !== undefined && !latestRemoves && latest.status === "failed")
    return { state: "failed" };
  // A failed step keeps its plan open with nothing ahead: what it needs, such as a change to the
  // app, is often worked on next.
  const open = project.planned.filter(
    ({ plan, finished }) => records.plans.includes(plan) && !finished,
  );
  const planAhead = !done && open.some(({ state }) => state !== "failed");
  if (release !== undefined && (!planAhead || isBehind(records, release)))
    return released(records, release);
  if (planAhead) return { state: "stalled" };
  return { state: "unpublished" };
}

/**
 * The next time, in milliseconds since the epoch, at which the clock alone changes what
 * publishState shows: the keep link's minutes left tick down. undefined when nothing depends on the
 * clock.
 */
export function changesAt(project: ProjectRead): number | undefined {
  const keep = recordsOf(project)?.keep;
  if (keep === undefined) return undefined;
  const left = Date.parse(keep.until) - project.now;
  return left > 0 ? project.now + (left % 60_000) + 1 : undefined;
}

function keepNotice(keep: PublishKeep, now: number): PublishKeepNotice {
  const { link, place } = keep;
  const left = Date.parse(keep.until) - now;
  if (left <= 0) return { place, passed: true };
  return { link, place, passed: false, minutesLeft: Math.floor(left / 60_000) };
}
