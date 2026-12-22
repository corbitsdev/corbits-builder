import { type } from "arktype";

// A folder's path from the app's root. A path that climbs out with .., starts at / or has a .
// segment would name a folder the release does not own, or one that two readers resolve to
// different places.
export const AppFolder = type(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/).narrow(
  (path, ctx) =>
    path.split("/").every((part) => part !== "." && part !== "..") ||
    ctx.mustBe("a folder relative to the app's root, without . or .."),
);

export const PortVariable = type(/^[A-Z][A-Z0-9_]*$/);
// A program that keeps running while a project is worked on, as a starter's run and a project's
// stack.run declare it: its command, a line it prints once it is ready, the environment variable
// given the free port it answers on, and any others it needs a free port in, such as an API a dev
// server sends requests on to.
export const AppRun = type({
  "+": "reject",
  command: "string > 0",
  "waitFor?": "/\\S/",
  port: PortVariable,
  extraPorts: PortVariable.array().default(() => []),
});
export type AppRun = typeof AppRun.infer;

// One of several programs a project's code holds, such as its web app and its watch app, each in a
// folder of its own; without a folder it runs at the app's root.
const AppTarget = AppRun.merge({ "folder?": AppFolder });
const TargetName = type(/^[a-z][a-z0-9-]*$/);
const AppTargets = type({
  "+": "reject",
  targets: type({ "[string]": AppTarget }),
  "shown?": TargetName,
}).narrow(
  ({ targets }, ctx) =>
    Object.keys(targets).every((name) => TargetName.allows(name)) ||
    ctx.mustBe("targets named in lowercase, such as watch"),
);
type AppTargets = typeof AppTargets.infer;

// The name an app declared before its project held a second one goes by.
const FIRST_TARGET = "app";

const listsTargets = (run: unknown) =>
  typeof run === "object" && run !== null && "targets" in run;

type RunTargets = { targets: AppTargets["targets"]; shown: string };

function readTargets(run: unknown): RunTargets | type.errors {
  if (!listsTargets(run)) {
    const only = AppRun(run);
    return only instanceof type.errors
      ? only
      : { targets: { [FIRST_TARGET]: only }, shown: FIRST_TARGET };
  }
  const read = AppTargets(run);
  if (read instanceof type.errors) return read;
  const { targets, shown = Object.keys(targets)[0] ?? FIRST_TARGET } = read;
  return { targets, shown };
}

/** The programs a project's stack.run names, and which one its preview shows. */
export function runTargets(run: unknown): RunTargets {
  const read = readTargets(run);
  return read instanceof type.errors
    ? { targets: {}, shown: FIRST_TARGET }
    : read;
}

/** The run the preview starts: the only one, or the shown target's, from its folder. */
export function shownRun(run: unknown): AppRun | type.errors {
  const read = readTargets(run);
  if (read instanceof type.errors) return read;
  const target = read.targets[read.shown];
  if (!target) return AppRun(undefined);
  const { folder, ...rest } = target;
  return folder === undefined
    ? rest
    : { ...rest, command: `cd ./${folder} && ${rest.command}` };
}

/**
 * What stack.run becomes once a run is saved over the one held: named targets join those already
 * there, so building a second program never drops the first one's run. Answers why when it cannot.
 */
export function savedRun(
  held: unknown,
  given: unknown,
): AppRun | AppTargets | string {
  if (!listsTargets(given)) {
    const run = AppRun(given);
    if (run instanceof type.errors) return run.summary;
    if (!listsTargets(held)) return run;
    return `this project runs ${Object.keys(runTargets(held).targets).join(", ")}: say which one this is, as { "targets": { "<name>": run } }`;
  }
  const added = AppTargets(given);
  if (added instanceof type.errors) return added.summary;
  const before = runTargets(held);
  const targets = { ...before.targets, ...added.targets };
  const shown =
    added.shown ??
    (before.shown in targets ? before.shown : Object.keys(targets)[0]);
  if (shown === undefined || !Object.hasOwn(targets, shown))
    return `shown must be one of ${Object.keys(targets).join(", ")}`;
  return { targets, shown };
}
