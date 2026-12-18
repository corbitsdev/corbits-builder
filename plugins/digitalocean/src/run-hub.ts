import type {
  ServerKeyBind,
  ServerKeyRefusalCode,
  ServerKeyRevoked,
  ServerKeyState,
} from "@corbits-builder/schemas/settings";
import { waitFor } from "./http-json.ts";

/**
 * A call to Builder that failed, for any reason. Its status and message stay out of the answer,
 * because they are Builder's and say nothing about DigitalOcean.
 */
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

/**
 * What the provisioning sequence needs of Builder. The sandbox's credential proxy and the run's
 * out/values.json give it (proxy-hub.ts); the sequence's tests give it a fake.
 */
export type RunHub = {
  projectId(): Promise<string>;
  // Only the values the run's action reads, the only ones a run may read.
  values(names: readonly string[]): Promise<Readonly<Record<string, unknown>>>;
  // Saves project values the run's action writes, null clearing one.
  record(values: Readonly<Record<string, unknown>>): Promise<void>;
  source(): Promise<AppFiles | undefined>;
  build(paths: readonly string[]): Promise<AppFiles | { refused: string }>;
  saveFolder(
    files: Readonly<Record<string, string>>,
  ): Promise<{ version: string } | { refused: string }>;
  // The server key the run provisions under name, or why Builder refuses it. The same key and label
  // are answered after the first ask.
  serverKey(
    name: string,
  ): Promise<ServerKeyState | { refused: ServerKeyRefusalCode }>;
  // What serverKey answers, but without making a key: undefined while none was asked for.
  heldServerKey(
    name: string,
  ): Promise<ServerKeyState | { refused: ServerKeyRefusalCode } | undefined>;
  // Has Builder sign in to the server with the issued key, pinned to its host key.
  bindServerKey(
    name: string,
    server: ServerKeyBind,
  ): Promise<ServerKeyState | { refused: ServerKeyRefusalCode }>;
  // Forgets the key made under name.
  revokeServerKey(name: string): Promise<ServerKeyRevoked>;
};

/** The clock a run's waits read and sleep with; a test passes its own. */
export type Clock = { now(): number; sleep(ms: number): Promise<void> };

export const realClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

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
    await waitFor((ms) => clock.sleep(ms), everyMs, signal);
    return true;
  };
}
