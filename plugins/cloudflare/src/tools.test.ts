import { expect, test } from "bun:test";
import type { RunHub } from "@corbits-builder/plugin/run-hub";
import type { AgentTools } from "@corbits-builder/plugin/tools";
import removeTools from "./remove-tools.ts";
import tools from "./tools.ts";

const PRODUCTION = {
  install: "bun install --frozen-lockfile",
  build: "bun run build",
  start: "bun run start",
  port: "PORT",
  data: [],
};
const WRANGLER = JSON.stringify({
  name: "app",
  main: "server/dist/worker.js",
  compatibility_date: "2026-11-01",
  compatibility_flags: ["nodejs_compat"],
});

// The cloudflare tools as the agent gets them, with no Cloudflare key saved, as the host answers
// for a credential the run may do without, and the project's hub as hub.
async function call(
  name: string,
  hub: RunHub,
  of: AgentTools = tools,
): Promise<string> {
  const tool = of.find((each) => each.name === name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  const result = await tool.run(tool.input.assert({}), {
    role: "cloudflare",
    call: { id: "call", name },
    signal: new AbortController().signal,
    hub,
    workspace: undefined,
    credentials: { http: async () => undefined, ssh: async () => undefined },
  });
  if (typeof result === "string") return result;
  if ("pending" in result) throw new Error("a fixed tool never holds a call");
  return result.content;
}

// A hub holding a saved app made to run on Workers and these values, recording into recorded.
function project(
  values: Record<string, unknown>,
  recorded: Record<string, unknown>[] = [],
): RunHub {
  const refused = async () => {
    throw new Error("not reached");
  };
  return {
    projectId: async () => "00000000-0000-4000-8000-000000000001",
    values: async (names) =>
      Object.fromEntries(names.map((name) => [name, values[name] ?? null])),
    record: async (saved) => {
      recorded.push({ ...saved });
    },
    source: async () => ({
      version: "v1",
      files: new Map([["wrangler.jsonc", new TextEncoder().encode(WRANGLER)]]),
    }),
    build: refused,
    saveFolder: refused,
    serverKey: refused,
    heldServerKey: refused,
    bindServerKey: refused,
    revokeServerKey: refused,
    savedResult: refused,
    fileArtifact: refused,
  } as RunHub;
}

test("with no key saved and no acceptance, no account is chosen", async () => {
  const answer = await call(
    "cloudflare_release",
    project({ "stack.production": PRODUCTION }),
  );
  expect(JSON.parse(answer)).toEqual({ ok: false, code: "no_account_chosen" });
});

test("taking down an app in a temporary account is refused in the code that says why, and records nothing", async () => {
  const recorded: Record<string, unknown>[] = [];
  const hub = project(
    {
      "cloudflare.site": {
        account: "acc-temp",
        script: "app",
        temporary: true,
      },
      "publish.release": {
        target: "cloudflare",
        url: "https://app.example.workers.dev/",
        version: "v1",
        at: "2026-11-18T10:00:00.000Z",
      },
      "publish.take-down": {
        target: "cloudflare",
        release: "2026-11-18T10:00:00.000Z",
      },
    },
    recorded,
  );
  const answer = await call("cloudflare_unpublish", hub, removeTools);
  expect(JSON.parse(answer)).toEqual({
    ok: false,
    code: "needs_own_account",
    temporary: true,
  });
  expect(recorded).toEqual([]);
});
