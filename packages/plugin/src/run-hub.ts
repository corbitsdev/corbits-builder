import type {
  AppBuildRefusal,
  AppFolderRefusal,
} from "@corbits-builder/schemas/app-files";
import type { ArtifactRef } from "@corbits-builder/schemas/artifact";
import type {
  ServerKeyBind,
  ServerKeyRefusalCode,
  ServerKeyRevoked,
  ServerKeyState,
} from "@corbits-builder/schemas/settings";
import { waitFor } from "./wait.ts";

/**
 * A tool's call to Builder's hub that failed, for any reason. Its status and message stay out of
 * the tool's answer, because they are Builder's and say nothing about the place the app is
 * published to.
 */
export class BuilderUnavailable extends Error {
  constructor(options?: ErrorOptions) {
    super("builder_unavailable", options);
    this.name = "BuilderUnavailable";
  }
}

/**
 * The hub answered the call and refused it, which asking again the same way will not change. Its
 * refusal is what the model may read to correct the call: the hub's code, and its hint and field
 * issues when it gives them. A fixed tool still answers it as builder_unavailable.
 */
export class HubRefused extends BuilderUnavailable {
  constructor(
    readonly refusal: string,
    options?: ErrorOptions,
  ) {
    super(options);
    this.name = "HubRefused";
  }
}

/** The saved app's files by their path from the app's root, and the version they hold. */
export type AppFiles = {
  // As a check reads the saved app's version: its commit, or v<N> for a filed version.
  version: string;
  files: ReadonlyMap<string, Uint8Array>;
};

/**
 * What a plugin's tool needs of the hub, for the run that calls it. The hub answers each call as a
 * function; a call that fails for Builder's reasons throws BuilderUnavailable, and one the hub
 * refused throws HubRefused.
 */
export type RunHub = {
  projectId(): Promise<string>;
  // Only the values the run's action reads, the only ones a run may read.
  values(names: readonly string[]): Promise<Readonly<Record<string, unknown>>>;
  // Saves project values the run's action writes, null clearing one.
  record(values: Readonly<Record<string, unknown>>): Promise<void>;
  // The saved app's source; undefined while the project has none.
  source(): Promise<AppFiles | undefined>;
  // The saved app built for production, only the paths named, or the hub's refusal of the build. A
  // build refused only because the project's checks are running is waited on for a while first.
  build(
    paths: readonly string[],
  ): Promise<AppFiles | { refused: AppBuildRefusal }>;
  // Saves these files into the folder the run's action can write to, by their paths inside it, and
  // answers the saved app's version. Files the app already holds make no new version.
  saveFolder(
    files: Readonly<Record<string, string>>,
  ): Promise<{ version: string } | { refused: AppFolderRefusal }>;
  // The server key the run's action provisions under name, or why the hub refuses it. The hub makes
  // the key on the first ask and answers with the same key and label after that.
  serverKey(
    name: string,
  ): Promise<ServerKeyState | { refused: ServerKeyRefusalCode }>;
  // What serverKey answers, but without the hub making a key: undefined while none was asked for.
  heldServerKey(
    name: string,
  ): Promise<ServerKeyState | { refused: ServerKeyRefusalCode } | undefined>;
  // Has the hub sign in to the server with the issued key, pinned to its host key, and save it as
  // the credential once that works. The server_ refusals may pass once the server is up.
  bindServerKey(
    name: string,
    server: ServerKeyBind,
  ): Promise<ServerKeyState | { refused: ServerKeyRefusalCode }>;
  // Forgets the key the run's plugin made under name and revokes the credential it became.
  revokeServerKey(name: string): Promise<ServerKeyRevoked>;
  // The full text of a tool result the run's log keeps under key, as a trimmed result names it;
  // undefined when the run has none under that key.
  savedResult(key: string): Promise<string | undefined>;
  // Files the next version of the project's artifact of this kind in the run's project, checked as
  // the hub checks every artifact a run files, and answers the version it filed.
  fileArtifact(artifact: {
    kind: string;
    title: string;
    content: string;
  }): Promise<ArtifactRef>;
};

/** The clock a wait reads and sleeps with; a test passes its own. */
export type Clock = { now(): number; sleep(ms: number): Promise<void> };

// How long to keep asking, from when (by default, from when the wait is made), and how often.
export type WaitWindow = { withinMs: number; everyMs: number; from?: number };

/**
 * Whether to ask again after a not-yet answer. While less than withinMs has passed since from, it
 * sleeps everyMs and answers true; after that it answers false. A cancelled run ends the sleep at
 * once and throws as a cancelled call does.
 */
export function waitingWithin(
  clock: Clock,
  signal: AbortSignal,
  { withinMs, everyMs, from = clock.now() }: WaitWindow,
): () => Promise<boolean> {
  return async () => {
    if (clock.now() - from >= withinMs) return false;
    await waitFor(clock.sleep, everyMs, signal);
    return true;
  };
}
