import { readFileSync } from "node:fs";
import { release, status, unpublish, type Deps } from "./cloudflare.ts";
import { proxiedFetch, savedKey } from "./proxy-fetch.ts";
import { sandboxHub } from "./sandbox-hub.ts";

// The one entry of the Cloudflare publish inside the sandbox. skills/cloudflare/publish.js is this
// file bundled, so it runs with bun and nothing installed (see publish-bundle.test.ts).

const TOOLS = { release, status, unpublish };
const USAGE =
  "usage: bun publish.js <release|status|unpublish> <cloudflare proxy address> <saved version number> '<project values as JSON>' (or @file)";

// Long enough for an app that just started to answer, short enough to leave the run its time.
const VISIT_TIMEOUT_MS = 10_000;

async function visit(url: string, signal: AbortSignal) {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(VISIT_TIMEOUT_MS)]),
    });
    await response.body?.cancel();
    return response.status;
  } catch (error) {
    if (signal.aborted) throw error;
    return undefined;
  }
}

function main(argv: readonly string[]) {
  const [name, proxy, versionText, valuesText] = argv;
  const tool =
    name === undefined ? undefined : TOOLS[name as keyof typeof TOOLS];
  if (
    tool === undefined ||
    proxy === undefined ||
    versionText === undefined ||
    valuesText === undefined ||
    !/^[1-9][0-9]*$/.test(versionText)
  ) {
    console.error(USAGE);
    return process.exit(2);
  }
  let values: unknown;
  try {
    values = JSON.parse(
      valuesText.startsWith("@")
        ? readFileSync(valuesText.slice(1), "utf8")
        : valuesText,
    );
  } catch {
    console.error(`the project values are not JSON\n${USAGE}`);
    return process.exit(2);
  }
  if (typeof values !== "object" || values === null || Array.isArray(values)) {
    console.error(`the project values must be one JSON object\n${USAGE}`);
    return process.exit(2);
  }
  const signal = new AbortController().signal;
  const through = proxiedFetch(proxy);
  const deps: Deps = {
    hub: sandboxHub({
      workspace: process.cwd(),
      version: Number(versionText),
      values: values as Record<string, unknown>,
    }),
    key: () => savedKey(proxy, signal),
    fetch: through,
    visit: (url) => visit(url, signal),
    sleep: (ms) => Bun.sleep(ms),
    now: () => new Date(),
    signal,
  };
  return tool(deps).then((outcome) => {
    console.log(JSON.stringify(outcome));
    process.exit(outcome.ok ? 0 : 1);
  });
}

await main(Bun.argv.slice(2));
