import { type } from "arktype";
import {
  AppRun,
  PortVariable,
} from "@corbits-builder/schemas/installed-workflows";

// A folder's path from the app's root. A path that climbs out with .., starts at / or has a .
// segment would name a folder the release does not own, or one that two readers resolve to
// different places.
const AppFolder = type(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/).narrow(
  (path, ctx) =>
    path.split("/").every((part) => part !== "." && part !== "..") ||
    ctx.mustBe("a folder relative to the app's root, without . or .."),
);

// A release runs the command as one line of a shell script, where a line break starts a second.
const AppCommand = type("string > 0").narrow(
  (command, ctx) => !/[\n\r\0]/.test(command) || ctx.mustBe("one line"),
);

// How the project's program runs in production, as opposed to while it is worked on. port names the
// environment variable it listens on. data lists the folders with what people entered, which must
// survive from one release to the next.
const AppProduction = type({
  "+": "reject",
  install: AppCommand,
  build: AppCommand,
  start: AppCommand,
  port: PortVariable,
  data: AppFolder.array(),
});

// Code a first build can start from. folder is the plugin's folder of files written as the
// project's first code. run says how its program starts so a person can open it, and production how
// it runs in production. setup prepares a fresh workspace.
export const AppStarter = type({
  "+": "reject",
  about: "string > 0",
  folder: "string > 0",
  "run?": AppRun,
  "production?": AppProduction,
  setup: "string > 0",
});
export type AppStarter = typeof AppStarter.infer;

// The project values that record the starter a project's code began from, how its program starts
// and how it runs in production, each null for code that began from none.
const STACK_VALUES = [
  "stack.starter",
  "stack.run",
  "stack.production",
];

/** The project values a project's code records for the starter it began from, or for none. */
export function starterValues(
  started: { name: string; starter: AppStarter } | null,
): Record<string, unknown> {
  if (started === null)
    return Object.fromEntries(STACK_VALUES.map((name) => [name, null]));
  const { name, starter } = started;
  return {
    "stack.starter": name,
    "stack.run": starter.run ?? null,
    "stack.production": starter.production ?? null,
  };
}

/**
 * How the project's program starts so a person can open it, from the project's stack.run, whatever
 * its stack: undefined when it has none, so it serves nothing, else the run or why it is not one.
 */
export function declaredRun(
  values: Readonly<Record<string, unknown>> | undefined,
) {
  const run = values?.["stack.run"];
  if (run === undefined || run === null) return undefined;
  return AppRun(run);
}

/**
 * How the project's program runs in production, from the project's stack.production: undefined
 * when it has none, so nothing says how to publish it, else the block or why it is not one.
 */
export function declaredProduction(
  values: Readonly<Record<string, unknown>> | undefined,
) {
  const production = values?.["stack.production"];
  if (production === undefined || production === null) return undefined;
  return AppProduction(production);
}
