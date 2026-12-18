// The hub as a plugin's tool reaches it for one run: each call is a direct call of the hub feature
// that owns the data, after run-authority decides what the run may do.
import { type, type ArkErrors } from "arktype";
import { getLogger } from "@corbits-builder/log";
import {
  BuilderUnavailable,
  HubRefused,
  type Clock,
  type RunHub,
  type WaitWindow,
  waitingWithin,
} from "@corbits-builder/plugin/run-hub";
import type { RunEvent } from "@corbits-builder/run-control";
import {
  AppBuildRefusal,
  AppFolderRefusal,
} from "@corbits-builder/schemas/app-files";
import { parseCompactedResultKey } from "@corbits-builder/schemas/saved-result";
import { ServerKeyRefusalCode } from "@corbits-builder/schemas/settings";
import { RequestError } from "../http/errors.ts";
import { errorMetadata } from "../request-error.ts";
import { resultText } from "../runs/content.ts";
import { allEvents } from "../runs/events.ts";
import { refusalJson } from "./tools/refusal.ts";
import type { HubServices } from "../services.ts";
import {
  assertFiles,
  assertReads,
  assertWrites,
  provisioningPlugin,
  writableFolder,
  type RunAuthority,
} from "./run-authority.ts";
import type { HostPorts, ServerKeyOwner } from "./tools/ports.ts";

const log = getLogger(["corbits-builder", "hub", "run-hub"]);

const realClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

// A save starts its checks, and they take the project's only command slot, so a publish started
// right after a save finds the build refused as busy. In recorded runs the builds check took 12 to
// 21 s from the save, and a save can start more than one command check in turn; 90 s waits out
// several.
const BUSY_WAIT: WaitWindow = { withinMs: 90_000, everyMs: 3_000 };

// A bind waits on the hub's sign-in to the server, which may take up to 20 s to give up on a server
// that is still starting. The call gets well over that before it counts as the hub not answering.
const BIND_TIMEOUT_MS = 45_000;

// The result the run's log keeps for a trimmed key. The log is read rather than the conversation,
// which after a compaction holds the trimmed note in its place.
function loggedResult(
  events: readonly RunEvent[],
  at: number,
  callId: string,
): string | undefined {
  let byCall: string | undefined;
  for (const event of events) {
    if (event.kind !== "turn") continue;
    for (const block of event.entry.content) {
      if (block.type !== "tool_result" || block.callId !== callId) continue;
      const text = resultText(block.content);
      if (Date.parse(event.entry.at) === at) return text;
      byCall ??= text;
    }
  }
  return byCall;
}

export type RunHubDeps = Pick<HubServices, "runs"> & {
  readonly host: HostPorts;
  readonly clock?: Clock;
};

/**
 * The hub for one call of one run. `authority` is the call's, read once by the context that made
 * it. A call the hub refused throws HubRefused with the refusal, so the tool can correct the call;
 * one that fails for Builder's reasons throws BuilderUnavailable. A cancelled run's call throws
 * what the call threw.
 */
export function createRunHub(
  { runs, host: ports, clock = realClock }: RunHubDeps,
  authority: () => Promise<RunAuthority>,
  signal: AbortSignal,
): RunHub {
  const hub = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof BuilderUnavailable) throw error;
      log.warn(
        "A run's hub call failed",
        error instanceof RequestError
          ? { errorCode: error.code }
          : errorMetadata(error),
      );
      if (
        error instanceof RequestError &&
        error.status >= 400 &&
        error.status < 500
      )
        throw new HubRefused(refusalJson(error), { cause: error });
      throw new BuilderUnavailable({ cause: error });
    }
  };
  // A RequestError with one of the codes is the hub's fixed answer for the tool to act on, whatever
  // its status: a server the hub cannot reach yet answers 502 with a code the tool waits on. Any
  // other failure is Builder's.
  const refusable = <Answer, Code extends string>(
    codes: (code: unknown) => Code | ArkErrors,
    call: () => Promise<Answer>,
  ) =>
    hub(async (): Promise<Answer | { refused: Code }> => {
      try {
        return await call();
      } catch (error) {
        if (!(error instanceof RequestError)) throw error;
        const code = codes(error.code);
        if (code instanceof type.errors) throw error;
        return { refused: code };
      }
    });
  const owner = async (name: string): Promise<ServerKeyOwner> => {
    const granted = await authority();
    const plugin = provisioningPlugin(granted, name);
    return { projectId: granted.scope.projectId, issuer: `plugin:${plugin}` };
  };
  const serverKeyCall = <Answer>(call: () => Promise<Answer>) =>
    refusable(ServerKeyRefusalCode, call);
  const buildOnce = (paths: readonly string[]) =>
    refusable(AppBuildRefusal, async () =>
      ports.app.build((await authority()).scope, paths, signal),
    );
  return {
    projectId: () => hub(async () => (await authority()).scope.projectId),
    values: (names) =>
      hub(async () => {
        const granted = await authority();
        assertReads(granted, names);
        return ports.values.read(granted.scope, names);
      }),
    record: (values) =>
      hub(async () => {
        const granted = await authority();
        assertWrites(granted, Object.keys(values));
        await ports.values.save(granted.scope, values);
      }),
    source: () => hub(async () => ports.app.files((await authority()).scope)),
    // The hub refuses a second command for a project instead of queueing it, so nothing holds its
    // runner waiting. The wait happens here, between short asks.
    build: async (paths) => {
      const busy = waitingWithin(clock, signal, BUSY_WAIT);
      for (;;) {
        const built = await buildOnce(paths);
        if (
          !("refused" in built) ||
          built.refused !== "app_command_running" ||
          !(await busy())
        )
          return built;
      }
    },
    saveFolder: (files) =>
      refusable(AppFolderRefusal, async () => {
        const granted = await authority();
        return ports.app.saveFolder(
          granted.scope,
          writableFolder(granted),
          files,
        );
      }),
    serverKey: (name) =>
      serverKeyCall(async () => ports.serverKeys.key(await owner(name), name)),
    heldServerKey: async (name) => {
      const held = await serverKeyCall(async () =>
        ports.serverKeys.state(await owner(name), name),
      );
      return "refused" in held && held.refused === "server_key_not_issued"
        ? undefined
        : held;
    },
    bindServerKey: (name, server) =>
      serverKeyCall(async () => {
        const bound = ports.serverKeys.bind(await owner(name), name, server);
        const timeout = Promise.withResolvers<never>();
        const timer = setTimeout(
          () => timeout.reject(new Error("server_key_bind_timed_out")),
          BIND_TIMEOUT_MS,
        );
        try {
          return await Promise.race([bound, timeout.promise]);
        } finally {
          clearTimeout(timer);
        }
      }),
    revokeServerKey: (name) =>
      hub(async () => ports.serverKeys.revoke(await owner(name), name)),
    savedResult: (key) =>
      hub(async () => {
        // A shell output spilled at call time is read from the workspace by its own read_file.
        const compacted = parseCompactedResultKey(key);
        if (compacted === undefined) return undefined;
        const { scope } = await authority();
        return loggedResult(
          await allEvents(runs, scope.actor, scope.run.runId),
          compacted.at,
          compacted.callId,
        );
      }),
    fileArtifact: (artifact) =>
      hub(async () => {
        const granted = await authority();
        assertFiles(granted, artifact.kind);
        return ports.documents.file(granted.scope, artifact);
      }),
  };
}
