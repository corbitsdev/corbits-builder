import type { ToolContext } from "@corbits-builder/plugin/tools";
import { visit } from "@corbits-builder/publish-contract";
import type { Fetch } from "./api.ts";
import type { Deps } from "./cloudflare.ts";
import { CREDENTIAL } from "./target.ts";

// The saved key's fetch, or undefined when the person saved none.
async function keyOf(context: ToolContext): Promise<Fetch | undefined> {
  const credential = await context.credentials.http(CREDENTIAL);
  if (credential === undefined) return undefined;
  return (url, init) => credential.fetch(url, init);
}

/** The deps one call of any Cloudflare tool gets, in the publish and remove tools alike. */
export const cloudflareDeps = (context: ToolContext): Deps => ({
  hub: context.hub,
  key: () => keyOf(context),
  fetch: (url, init) => fetch(url, init),
  visit: (url) => visit(url, context.signal),
  sleep: (ms) => Bun.sleep(ms),
  now: () => new Date(),
  signal: context.signal,
});
