import { type } from "arktype";
import { AppStarter, parsed } from "@corbits-builder/plugin";
import type {
  AppBuildRefusal,
  AppFolderRefusal,
} from "@corbits-builder/schemas/app-files";
import {
  PUBLISH_HOLDING,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
  PublishHolding,
  takeDownStands,
} from "@corbits-builder/publish-contract";

// The pieces of Danny's publish logic that main takes from Interchange packages (run-hub, tools,
// publish-contract/folder). The logic imports them from here, so its own files stay as they are
// on main and only this file and sandbox-hub.ts know the publish runs in a sandbox.

/** The hub could not be reached or answered something this code does not know. */
export class BuilderUnavailable extends Error {
  constructor(options?: ErrorOptions) {
    super("builder_unavailable", options);
    this.name = "BuilderUnavailable";
  }
}

/** The saved app's files by their path from the app's root, and the version they hold. */
export type AppFiles = {
  version: string;
  files: ReadonlyMap<string, Uint8Array>;
};

/** What a publish needs of the project, in the sandbox as on main. */
export type RunHub = {
  values(names: readonly string[]): Promise<Readonly<Record<string, unknown>>>;
  record(values: Readonly<Record<string, unknown>>): Promise<void>;
  source(): Promise<AppFiles | undefined>;
  build(
    paths: readonly string[],
  ): Promise<AppFiles | { refused: AppBuildRefusal }>;
  saveFolder(
    files: Readonly<Record<string, string>>,
  ): Promise<{ version: string } | { refused: AppFolderRefusal }>;
};

export type Clock = { now(): number; sleep(ms: number): Promise<void> };
export type WaitWindow = { withinMs: number; everyMs: number; from?: number };

/**
 * Whether to ask again after a not-yet answer. While less than withinMs has passed since from, it
 * sleeps everyMs and answers true; after that it answers false.
 */
export function waitingWithin(
  clock: Clock,
  signal: AbortSignal,
  { withinMs, everyMs, from = clock.now() }: WaitWindow,
): () => Promise<boolean> {
  return async () => {
    signal.throwIfAborted();
    if (clock.now() - from >= withinMs) return false;
    await clock.sleep(everyMs);
    signal.throwIfAborted();
    return true;
  };
}

// undefined is a field left out of the JSON answer.
type Field = string | number | boolean | undefined;

/** What a publish answers: ok, or one fixed code with a few typed fields. */
export type Outcome<Code extends string = string> =
  | ({ ok: true } & Record<string, Field>)
  | ({ ok: false; code: Code } & Record<string, Field>);

export const failed = <Code extends string>(
  code: Code,
  fields: Record<string, Field> = {},
): Outcome<Code> => ({ ok: false, code, ...fields });

// stack.production as AppStarter declares it, read by the same type.
const Production = AppStarter.get("production");
export type AppProduction = NonNullable<typeof AppStarter.infer.production>;

/** How the app runs in production: undefined when it says nothing, else the block or why it is not one. */
export function declaredProduction(
  values: Readonly<Record<string, unknown>> | undefined,
) {
  const production = values?.["stack.production"];
  if (production === undefined || production === null) return undefined;
  return Production(production) as AppProduction | type.errors;
}

export const TAKE_DOWN_VALUES = [
  PUBLISH_TAKE_DOWN,
  PUBLISH_RELEASE,
  PUBLISH_HOLDING,
] as const;

// A release as the publish logic reads and writes it. Main's contract keeps the saved app's version
// as text; this tree's keeps a whole number, and sandbox-hub.ts converts at the project's values.
export const PublishRelease = type({
  "+": "reject",
  target: "string > 0",
  url: type("string.url").and(/^https?:\/\//),
  version: "string > 0",
  at: "string.date.iso",
  "replaceable?": "false",
});
export type PublishRelease = typeof PublishRelease.infer;

/** Whether a target's take-down tool may act, from the values TAKE_DOWN_VALUES names. */
export const takeDownAgreed = (
  values: Readonly<Record<string, unknown>>,
  target: string,
) =>
  takeDownStands(
    values[PUBLISH_TAKE_DOWN],
    target,
    parsed(PublishRelease(values[PUBLISH_RELEASE])),
    parsed(PublishHolding(values[PUBLISH_HOLDING])),
  );

/**
 * Saves a target's publish folder into the app and answers the new version, or undefined when the
 * app already held it. Saving never fails a publish: a refusal or an unreachable hub means the app
 * is published as read.
 */
export async function savedNewVersion(
  hub: Pick<RunHub, "saveFolder">,
  folder: Readonly<Record<string, string>>,
  version: string,
): Promise<string | undefined> {
  try {
    const saved = await hub.saveFolder(folder);
    if ("refused" in saved || saved.version === version) return undefined;
    return saved.version;
  } catch (error) {
    if (error instanceof BuilderUnavailable) return undefined;
    throw error;
  }
}

/**
 * A publish folder's settings file: the opening comment, then each setting as a NAME=value line
 * under its own comment. publish.sh reads each value literally to the end of its line.
 */
export function settingsFile(
  opening: string,
  settings: readonly (readonly [name: string, value: string, about: string])[],
): string {
  const comment = (words: string) => words.replace(/^/gm, "# ");
  return `${[
    comment(opening),
    ...settings.map(
      ([name, value, about]) => `${comment(about)}\n${name}=${value}`,
    ),
  ].join("\n\n")}\n`;
}
