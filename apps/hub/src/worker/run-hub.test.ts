import { expect, test } from "bun:test";
import {
  BuilderUnavailable,
  type AppFiles,
} from "@corbits-builder/plugin/run-hub";
import type { RunEvent } from "@corbits-builder/run-control";
import type { WorkflowAction } from "@corbits-builder/plugin-host/plugins";
import { RequestError } from "../http/errors.ts";
import type { RunAuthority } from "./run-authority.ts";
import { createRunHub } from "./run-hub.ts";
import type { HostPorts, RunScope } from "./tools/ports.ts";

const SCOPE = {
  run: {
    runId: "run-1",
    directorRef: "specialist/cloudflare/publisher",
    labels: { workspace: "tenant", project: "project" },
  },
  actor: { userId: "person", tenantId: "tenant" },
  projectId: "project",
  tenantId: "tenant",
} as unknown as RunScope;

const ACTION = {
  plugin: "cloudflare",
  action: "publish",
  builder: {
    reads: ["cloudflare.account"],
    writes: ["cloudflare.site"],
    writesToFolder: "public/.well-known",
    provisions: ["cloudflare-server"],
  },
} as unknown as WorkflowAction;

const AUTHORITY: RunAuthority = {
  scope: SCOPE,
  role: undefined,
  row: {
    runId: "run-1",
    projectId: "project",
    parentRunId: "coordinator-run",
    plugin: "cloudflare",
    action: "publish",
    role: "publisher",
    slot: "publisher",
    planStep: null,
    concept: null,
    record: null,
    createdAt: new Date(0),
  } as unknown as RunAuthority["row"],
  action: ACTION,
};

// A clock whose sleeps pass at once, so the busy wait is counted rather than waited.
function clock() {
  let now = 0;
  return {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
    },
  };
}

function hub(
  ports: Partial<{ [K in keyof HostPorts]: Partial<HostPorts[K]> }>,
  events: readonly RunEvent[] = [],
  authority: RunAuthority = AUTHORITY,
) {
  return createRunHub(
    {
      runs: { events: async () => ({ events: [...events] }) } as never,
      host: ports as unknown as HostPorts,
      clock: clock(),
    },
    async () => authority,
    new AbortController().signal,
  );
}

const appFiles = (entries: Record<string, string>): AppFiles => ({
  version: "v1",
  files: new Map(
    Object.entries(entries).map(([path, text]) => [
      path,
      new TextEncoder().encode(text),
    ]),
  ),
});

test("a value the run's action does not read is refused before the hub reads anything", async () => {
  let read = false;
  const runHub = hub({
    values: {
      read: async () => {
        read = true;
        return {};
      },
    },
  });
  await expect(runHub.values(["cloudflare.account"])).resolves.toEqual({});
  read = false;
  await expect(runHub.values(["coder.secret"])).rejects.toBeInstanceOf(
    BuilderUnavailable,
  );
  expect(read).toBe(false);
});

test("record saves only what the run's action writes", async () => {
  const saved: unknown[] = [];
  const runHub = hub({
    values: {
      save: async (_scope, values) => {
        saved.push(values);
        return values;
      },
    },
  });
  await runHub.record({ "cloudflare.site": "dogs.example" });
  await expect(runHub.record({ "stack.language": "Go" })).rejects.toThrow();
  expect(saved).toEqual([{ "cloudflare.site": "dogs.example" }]);
});

test("a build refused as busy is asked again until the project's command slot frees", async () => {
  let asked = 0;
  const runHub = hub({
    app: {
      build: async () => {
        asked += 1;
        if (asked < 3) throw new RequestError(409, "app_command_running");
        return appFiles({ "index.html": "<h1>Dogs</h1>" });
      },
    },
  });
  const built = await runHub.build(["dist"]);
  expect(asked).toBe(3);
  if ("refused" in built) throw new Error("the build was refused");
  expect(new TextDecoder().decode(built.files.get("index.html"))).toBe(
    "<h1>Dogs</h1>",
  );
});

test("a build the hub refuses for a reason it names is answered as that refusal", async () => {
  const runHub = hub({
    app: {
      build: async () => {
        throw new RequestError(409, "build_failed");
      },
    },
  });
  await expect(runHub.build(["dist"])).resolves.toEqual({
    refused: "build_failed",
  });
});

test("saveFolder writes to the one folder the action declares", async () => {
  const folders: string[] = [];
  const runHub = hub({
    app: {
      saveFolder: async (_scope, folder) => {
        folders.push(folder);
        return { version: "v2" };
      },
    },
  });
  await expect(runHub.saveFolder({ "a.txt": "a" })).resolves.toEqual({
    version: "v2",
  });
  expect(folders).toEqual(["public/.well-known"]);
});

test("a server key is asked for only for a credential the action provisions, as its plugin's", async () => {
  const owners: unknown[] = [];
  const runHub = hub({
    serverKeys: {
      state: async (owner) => {
        owners.push(owner);
        throw new RequestError(404, "server_key_not_issued");
      },
    },
  });
  await expect(runHub.heldServerKey("cloudflare-server")).resolves.toBe(
    undefined,
  );
  expect(owners).toEqual([
    { projectId: "project", issuer: "plugin:cloudflare" },
  ]);
  await expect(runHub.heldServerKey("other-server")).rejects.toBeInstanceOf(
    BuilderUnavailable,
  );
});

test("a trimmed result is read back from the run's log by the key its note names", async () => {
  const at = "2026-01-02T03:04:05.000Z";
  const events = [
    {
      kind: "turn",
      seq: 4,
      at,
      entry: {
        seq: 4,
        at,
        role: "user",
        content: [
          {
            type: "tool_result",
            callId: "call-9",
            content: "the whole result",
          },
        ],
      },
    },
  ] as unknown as RunEvent[];
  const runHub = hub({}, events);
  await expect(
    runHub.savedResult(`${String(Date.parse(at))}-call-9`),
  ).resolves.toBe("the whole result");
  await expect(runHub.savedResult("1-call-unknown")).resolves.toBe(undefined);
  await expect(runHub.savedResult("../etc/passwd")).resolves.toBe(undefined);
});
