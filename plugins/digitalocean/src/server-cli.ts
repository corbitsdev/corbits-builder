// Makes, looks at or deletes the person's server at DigitalOcean, with the same sequence the
// plugin's tests drive (./provision.ts), through Builder's credential proxy:
//   bun .skills/digitalocean/server.js <create|status|remove> \
//     --digitalocean <proxy url of digitalocean> --server <proxy url of digitalocean-server> \
//     [--values '<project values the assignment gave, as JSON>']
// It reads and writes project values in out/values.json, prints the outcome as one line of JSON,
// and exits 0 for ok and 1 for a failure code.
//
// The sandbox gives a skill only the files in its own folder, so this file is bundled into
// skills/digitalocean/server.js with
//   bun build plugins/digitalocean/src/server-cli.ts --target=bun \
//     --outfile plugins/digitalocean/skills/digitalocean/server.js
// and that bundle is what ships.
import { randomBytes } from "node:crypto";
import { digitalOcean, type Client } from "./api.ts";
import { makeHostKey } from "./host-key.ts";
import { proxyFetch, proxyHub } from "./proxy-hub.ts";
import {
  createServer,
  removeServer,
  serverStatus,
  type Deps,
} from "./provision.ts";
import { BuilderUnavailable, realClock } from "./run-hub.ts";
import { failed } from "./tools.ts";

const COMMANDS = {
  create: createServer,
  status: serverStatus,
  remove: removeServer,
};
// An agent without a workspace gets ten minutes for its whole run; no call outlasts that.
const RUN_MS = 10 * 60_000;
const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

function usage(why: string): never {
  console.error(
    `${why}\nusage: bun server.js <create|status|remove> --digitalocean <url> --server <url> [--values '<json>']`,
  );
  process.exit(2);
}

const [command, ...rest] = Bun.argv.slice(2);
if (command === undefined || !(command in COMMANDS))
  usage("say what to do: create, status or remove");
const flag = (name: string) => {
  const at = rest.indexOf(`--${name}`);
  return at < 0 ? undefined : rest[at + 1];
};
const digitalocean = flag("digitalocean");
const server = flag("server");
if (!digitalocean || !server)
  usage("give the proxy urls of digitalocean and digitalocean-server");

let assigned: Record<string, unknown> = {};
const given = flag("values");
if (given !== undefined) {
  const parsed: unknown = JSON.parse(given);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    usage("--values is one JSON object keyed by value name");
  assigned = { ...parsed };
}

const signal = AbortSignal.any([
  AbortSignal.timeout(RUN_MS),
  ...(["SIGINT", "SIGTERM"] as const).map((name) => {
    const stop = new AbortController();
    process.once(name, () => stop.abort());
    return stop.signal;
  }),
]);

// The credential's fetch adds the person's token at the proxy; its path is DigitalOcean's.
const capabilities: Client["capabilities"] = {
  resolve: () => ({
    resolve: async () => ({
      kind: "http",
      fetch: proxyFetch(digitalocean),
    }),
  }),
};

const deps: Deps = {
  vendor: digitalOcean({
    capabilities,
    handle: "digitalocean",
    signal,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }),
  hub: proxyHub({
    serverUrl: server.replace(/\/$/, ""),
    valuesFile: "out/values.json",
    keyFile: "out/digitalocean-key.json",
    assigned,
    newLabel: () =>
      `builder-${Array.from(randomBytes(12), (byte) => LETTERS[byte % LETTERS.length]).join("")}`,
  }),
  clock: realClock,
  now: () => new Date(),
  hostKey: makeHostKey,
  signal,
};

// Builder refusing a call, as when a take-down was not agreed, ends the call with a code. What the
// sequence had recorded stays as it was, so a server that still bills stays on record.
let outcome;
try {
  outcome = await COMMANDS[command as keyof typeof COMMANDS](deps);
} catch (error) {
  if (!(error instanceof BuilderUnavailable)) throw error;
  outcome = failed("builder_unavailable");
}
console.log(JSON.stringify(outcome));
process.exit(outcome.ok ? 0 : 1);
