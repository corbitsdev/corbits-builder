import type { ToolContext } from "@corbits-builder/plugin/tools";
import { digitalOcean } from "./api.ts";
import { makeHostKey } from "./host-key.ts";
import type { Deps } from "./provision.ts";
import { CREDENTIAL } from "./target.ts";

/** The Deps for one call of the create, status or remove tools. */
export const provisionDeps = (context: ToolContext): Deps => ({
  vendor: digitalOcean({
    credential: () => context.credentials.http(CREDENTIAL),
    signal: context.signal,
    sleep: (ms) => Bun.sleep(ms),
  }),
  hub: context.hub,
  clock: { now: () => performance.now(), sleep: (ms) => Bun.sleep(ms) },
  now: () => new Date(),
  hostKey: makeHostKey,
  signal: context.signal,
});
