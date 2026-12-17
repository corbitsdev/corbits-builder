// Where publishing the project's app stands, worked out from the project as a surface reads it.
import { parsed, type ProjectRead, type RunRead } from "@corbits-builder/plugin";
import {
  APP_KIND,
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
  PublishHolding,
  PublishKeep,
  PublishRelease,
  PublishTakeDown,
  recordedFor,
  takeDownStands,
} from "@corbits-builder/publish-contract";
import { PUBLISH_ASKED, PUBLISH_GROUP, PublishAsked } from "../go-ahead.ts";

// The fact Builder records once an app is filed, which the coder does only after its checks pass.
const APP_FILED = "app_exists";

/** Where publishing stands, with what each state shows. */
export type PublishState =
  | { state: "unpublished" }
  /**
   * A publish is under way. Either a run is at work on it, or the project is busy while the publish
   * waits, for example for a change the app needs before it can go out or for the coordinator to
   * take up a run's report.
   */
  | { state: "publishing" }
  /** A publish was started and has work ahead, but nothing is at work and nothing is asked. */
  | { state: "stalled" }
  /** A screen of a publish plan's plugin asks the person something that publishing waits on. */
  | { state: "needsYou" }
  /** A release of the saved app is recorded; nothing asks the target whether it still serves it. */
  | { state: "published"; url: string; at: string }
  /** The saved app changed since the recorded release went out, and no publish has started since. */
  | { state: "changes"; url: string; at: string }
  | { state: "failed" }
  /** A run of a publish plan's take-down action is at work, or the person asked for one not yet done. */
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
 * whether the person can ask to take down what is published or held.
 */
export type Publishing = {
  state: PublishState;
  keep: PublishKeepNotice | null;
  holding: PublishHolding | null;
  takeDown: boolean;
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

const atWork = (run: RunRead) => run.status === "running";

const endOf = (run: RunRead) => Date.parse(run.endedAt ?? run.startedAt);

// What publishing turns on, from the project as a surface reads it.
type Records = {
  project: ProjectRead;
  // The handles of the offered publish plans and their take-down actions.
  plans: readonly string[];
  takeDowns: readonly { plugin: string; action: string }[];
  // The plugins the publish plans name, which is every target, and their runs.
  targets: ReadonlySet<string>;
  runs: readonly RunRead[];
  release: PublishRelease | undefined;
  holding: PublishHolding | undefined;
  keep: PublishKeep | undefined;
  takeDownAsked: PublishTakeDown | undefined;
  // The person's latest press, while the coordinator has not settled since; else null.
  pressed: PublishAsked["for"] | null;
  // Something is at work on the project, or on its way to the coordinator.
  busy: boolean;
};

// Whether the coordinator settled after an ISO time: absent, it never settled.
const settledAfter = ({ coordinator }: ProjectRead, at: string) =>
  coordinator.settledAt !== undefined &&
  Date.parse(coordinator.settledAt) > Date.parse(at);

/**
 * Whether anything is at work on the project, or on its way to the coordinator. A publish or a
 * take-down is a chain of hand-offs: a run that completes or fails reports to the coordinator, which
 * takes up the next step. Between the run ending and the coordinator taking up its report nothing is
 * at work, but the coordinator has not settled since. A cancelled run was stopped, and hands nothing
 * on.
 */
function busyOn(project: ProjectRead) {
  return (
    project.coordinator.working ||
    project.runs.some(
      (run) =>
        atWork(run) ||
        (run.status !== "cancelled" &&
          run.endedAt !== undefined &&
          !settledAfter(project, run.endedAt)),
    )
  );
}

/**
 * What publishing turns on; undefined while the tab has nothing to show. The tab shows once there
 * is an app filed after its checks and somewhere to publish it, and whenever something is
 * published, held or waiting to be kept, whatever else is true.
 */
function recordsOf(project: ProjectRead): Records | undefined {
  const offered = project.plans(PUBLISH_GROUP);
  const release = parsed(PublishRelease(project.value(PUBLISH_RELEASE)));
  const holding = parsed(PublishHolding(project.value(PUBLISH_HOLDING)));
  const keep = parsed(PublishKeep(project.value(PUBLISH_KEEP)));
  const publishable = project.facts.has(APP_FILED) && offered.length > 0;
  if (
    !publishable &&
    release === undefined &&
    holding === undefined &&
    keep === undefined
  )
    return undefined;
  const takeDowns = offered.flatMap(({ takeDown }) =>
    takeDown === undefined ? [] : [takeDown],
  );
  const targets = new Set([
    ...offered.flatMap(({ plugins }) => plugins),
    ...takeDowns.map(({ plugin }) => plugin),
  ]);
  const asked = parsed(PublishAsked(project.value(PUBLISH_ASKED)));
  return {
    project,
    plans: offered.map(({ handle }) => handle),
    takeDowns,
    targets,
    runs: project.runs.filter((run) => targets.has(run.plugin)),
    release,
    holding,
    keep,
    takeDownAsked: parsed(PublishTakeDown(project.value(PUBLISH_TAKE_DOWN))),
    // The press wakes the coordinator, which starts the work or tells the person why not before it
    // settles; until then nothing else records that the person asked.
    pressed:
      asked === undefined || settledAfter(project, asked.at)
        ? null
        : asked.for,
    busy: busyOn(project),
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
  };
}

// Whether a run is of an action a publish plan takes down with.
const removes = (records: Records, run: RunRead) =>
  records.takeDowns.some(
    ({ plugin, action }) => plugin === run.plugin && action === run.action,
  );

// Whether target still has a release or a holding recorded that a take-down of it would remove.
const stillRecorded = ({ release, holding }: Records, target: string) =>
  Object.keys(recordedFor(target, release, holding)).length > 0;

// The publishing run started last, which says how the latest publish or take-down went.
const latestOf = (runs: readonly RunRead[]): RunRead | undefined =>
  [...runs].sort(
    (left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt),
  )[0];

// The person's go-ahead to take down still applies to the target it names: the removal is not done.
const askedToTakeDown = ({ takeDownAsked, release, holding }: Records) =>
  takeDownAsked !== undefined &&
  takeDownStands(takeDownAsked, takeDownAsked.target, release, holding);

// A completed take-down leaves the publish plan unfinished while the coordinator is still telling
// the person. None of that is a publish.
const tookDown = (records: Records, latest: RunRead) =>
  removes(records, latest) &&
  latest.status === "completed" &&
  (records.release === undefined ||
    Date.parse(records.release.at) <= endOf(latest));

// The saved app is at another version than the release, and no publish started since it went out.
function isBehind(records: Records, release: PublishRelease) {
  const app = records.project.artifacts.findLast(
    ({ kind }) => kind === APP_KIND,
  );
  const out = Date.parse(release.at);
  return (
    app !== undefined &&
    app.version !== release.version &&
    !records.runs.some(
      (run) => !removes(records, run) && Date.parse(run.startedAt) > out,
    )
  );
}

// What a recorded release shows: published, or changes to publish once the saved app moved on.
const released = (records: Records, release: PublishRelease): PublishState => ({
  state: isBehind(records, release) ? "changes" : "published",
  url: release.url,
  at: release.at,
});

function standing(records: Records): PublishState {
  const { project, release } = records;
  if (project.asking.some(({ plugin }) => records.targets.has(plugin)))
    return { state: "needsYou" };
  const running = records.runs.filter(atWork);
  if (running.some((run) => removes(records, run)))
    return { state: "takingDown" };
  if (running.length > 0) return { state: "publishing" };
  if (records.pressed === "takeDown") return { state: "takingDown" };
  if (records.pressed === "publish") return { state: "publishing" };
  const latest = latestOf(records.runs);
  const latestRemoves = latest !== undefined && removes(records, latest);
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
  if (records.busy && askedToTakeDown(records)) return { state: "takingDown" };
  const done = latest !== undefined && tookDown(records, latest);
  // The latest publish recorded the release, even if it stopped after: it may have stopped at an
  // address slow to start answering, before its check ran.
  const wentOut =
    release !== undefined &&
    latest !== undefined &&
    !latestRemoves &&
    Date.parse(release.at) >= Date.parse(latest.startedAt);
  const open = project.planned.filter(
    ({ plan, finished }) => records.plans.includes(plan) && !finished,
  );
  if (records.busy && !done && !wentOut && open.length > 0)
    return { state: "publishing" };
  if (wentOut) return released(records, release);
  if (latest !== undefined && !latestRemoves && latest.status === "failed")
    return { state: "failed" };
  // A failed step keeps its plan open with nothing ahead: what it needs, such as a change to the
  // app, is often worked on next.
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
