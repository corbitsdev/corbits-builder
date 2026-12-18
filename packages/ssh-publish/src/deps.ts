import { cappedBody } from "@corbits-builder/plugin/http-json";
import { fixedTools, type ToolContext } from "@corbits-builder/plugin/tools";
import { visit } from "@corbits-builder/publish-contract";
import { release, status, type Deps } from "./release.ts";

const MAX_RUNTIME_BYTES = 256 * 1024 * 1024;
// A slower download would leave a first release too little of its time limit to build in.
const RUNTIME_DOWNLOAD_MS = 2 * 60_000;
const OUTSIDE_TRIES = 3;
const OUTSIDE_WAIT_MS = 3_000;

// Any HTTP response counts: this only checks that the server is reachable on port 80.
async function answersFromOutside(url: string, signal: AbortSignal) {
  for (let tried = 1; ; tried++) {
    if ((await visit(url, signal)) !== undefined) return true;
    if (tried === OUTSIDE_TRIES) return false;
    await Bun.sleep(OUTSIDE_WAIT_MS);
  }
}

/**
 * The deps fixedTools passes a tool call. They reach the server through the plugin's ssh credential
 * named `credential`.
 */
export const sshReleaseDeps =
  (credential: string) =>
  ({ credentials, hub, signal }: ToolContext): Deps => ({
    server: async () => {
      const server = await credentials.ssh(credential);
      if (server === undefined)
        throw new Error(`${credential} is not bound for this run`);
      return server;
    },
    hub,
    answersFromOutside: (url) => answersFromOutside(url, signal),
    download: async (url) => {
      const response = await fetch(url, {
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(RUNTIME_DOWNLOAD_MS),
        ]),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`runtime_download_${response.status}`);
      }
      return cappedBody(response, MAX_RUNTIME_BYTES);
    },
    now: () => new Date(),
    signal,
  });

/** A tool the model reads: its name and what it is told the tool does. */
type Named = { name: string; description: string };

/**
 * The publish tools for a target that publishes over SSH. One publishes the saved app and records
 * the release under `target`; the other says whether the app is up. Each takes its name and
 * description from the plugin, and reaches the server through the plugin's ssh credential named
 * `credential`.
 */
export const sshReleaseTools = (options: {
  target: string;
  credential: string;
  release: Named;
  status: Named;
}) =>
  fixedTools<Deps>({
    credentials: [options.credential],
    tools: {
      [options.release.name]: {
        description: options.release.description,
        run: (deps) => release(options.target, deps),
      },
      [options.status.name]: {
        description: options.status.description,
        run: status,
      },
    },
    deps: sshReleaseDeps(options.credential),
  });
