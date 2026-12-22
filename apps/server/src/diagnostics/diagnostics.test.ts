import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tool } from "@corbits-builder/ai";
import { unzip } from "@corbits/zip";
import { defineAgent } from "@corbits-experimental/core";
import {
  callTool,
  createInferenceScripted,
  say,
} from "@corbits-experimental/core-adapter-inference-scripted";
import { mountAuth } from "../auth/auth.ts";
import {
  createLocalSessionCookie,
  SINGLE_USER,
} from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import { openCore, type Core } from "../core/runtime.ts";
import { ChatGptKeys } from "../credentials/logins.ts";
import { PluginCredentials } from "../credentials/plugin-credentials.ts";
import { Vault } from "../credentials/vault.ts";
import * as dbModule from "../db/db.ts";
import { migrate } from "../db/db.ts";
import { env } from "../db/environment.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import { PLUGINS_FOLDER } from "../plugins/catalog.ts";
import { projectRoot } from "../projects/app-folder.ts";
import { Project } from "../projects/project.ts";
import { Settings } from "../settings/settings.ts";
import { mountDiagnostics } from "./diagnostics.ts";

const TENANT_ID = "ws-diagnostics-test";
// A key with a quote and a backslash, as JSON writes them escaped inside a log line.
const SECRET = 'sk-live-"diag"\\0123456789abcdef';
const originalSingleUser = env.BUILDER_SINGLE_USER;
const dirs: string[] = [];

beforeAll(async () => {
  env.BUILDER_SINGLE_USER = true;
  await migrate();
});

afterAll(async () => {
  env.BUILDER_SINGLE_USER = originalSingleUser;
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});

// The diagnostics routes over a workspace holding a secret and, given one, a project, as its owner
// or a plain member on this machine sees them.
async function fixture(
  core: Core,
  record?: ProjectRecord,
  role: "owner" | "member" = "owner",
) {
  const dir = await mkdtemp(join(tmpdir(), "builder-diagnostics-"));
  dirs.push(dir);
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  try {
    const store = await Store.open();
    store.state.workspaces.push({
      id: TENANT_ID,
      name: "Diagnostics Test",
      ownerId: role === "owner" ? SINGLE_USER.id : "someone-else",
      createdAt: new Date().toISOString(),
    });
    if (role === "member")
      store.state.members.push({
        tenantId: TENANT_ID,
        userId: SINGLE_USER.id,
        roles: ["member"],
        joinedAt: new Date().toISOString(),
      });
    if (record !== undefined) store.state.projects.push(record);
    store.save = async () => {};
    const vault = await Vault.open(join(dir, "vault.key"));
    vault.save = async () => {};
    await vault.addCredential({
      tenantId: TENANT_ID,
      providerId: "anthropic",
      name: "anthropic",
      type: "api_key",
      secret: SECRET,
    });
    const credentials = await PluginCredentials.open(
      vault,
      new URL("http://127.0.0.1:8100"),
    );
    const router = new Router(store);
    mountAuth(router, store);
    mountDiagnostics(router, {
      store,
      settings: new Settings(store, vault, new ChatGptKeys(vault), credentials),
      vault,
      credentials,
      dataDirectory: dir,
      core,
    });
    const cookie =
      createLocalSessionCookie(new Request("http://localhost:8100/")).split(
        ";",
      )[0] ?? "";
    // A GET without a body, a POST with one.
    const call = (path: string, body?: object) =>
      router.fetch(
        new Request(`http://localhost:8100/api/tenants/${TENANT_ID}${path}`, {
          ...(body === undefined
            ? {}
            : { method: "POST", body: JSON.stringify(body) }),
          headers: {
            host: "localhost:8100",
            cookie,
            "content-type": "application/json",
          },
        }),
      );
    return { dir, call };
  } finally {
    readSpy.mockRestore();
  }
}

test("the debug bundle carries the project's logs and export but no secret value anywhere", async () => {
  const projectId = `sb-diag-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const record: ProjectRecord = {
    projectId,
    tenantId: TENANT_ID,
    title: "Diagnostics",
    status: "active",
    shippedAt: null,
    profile: null,
    createdAt: now,
    updatedAt: now,
  };
  const shellTool: Tool = {
    name: "shell",
    description: "Test shell",
    inputSchema: { type: "object", properties: {} },
    handler: () => `exit code 0\nANTHROPIC_API_KEY=${SECRET}`,
  };
  const core = openCore({
    dbPath: ":memory:",
    inference: createInferenceScripted({
      script: [callTool("shell", { command: `echo ${SECRET}` }), say("done")],
    }),
  });
  const { dir, call } = await fixture(core, record);
  try {
    const project = await Project.open(
      projectId,
      projectRoot(dir, projectId),
      core,
      {
        tenantId: TENANT_ID,
        workspaceId: TENANT_ID,
        principal: SINGLE_USER.id,
      },
    );
    await project.file({
      kind: "product_requirements",
      title: "PRD",
      content: `# Keys\n\nUse ${SECRET} to call the model.`,
    });
    const childKey = `${projectId}/agent-1`;
    core.registerChild(childKey, {
      director: defineAgent({
        id: "specialist",
        systemPrompt: "You are a specialist.",
        conversation: "open",
        tools: [shellTool],
      }),
      shellTool,
    });
    await core.runtime.run(core.childDirector, {
      trigger: { type: "message", payload: "print the key" },
      labels: { projectId, childKey },
    });
    core.unregisterChild(childKey);

    const response = await call(`/projects/${projectId}/diagnostics/bundle`, {
      report: {
        openedAt: now,
        expected: "The key to stay out of the files",
        happened: `The coder printed ${SECRET}`,
      },
      client: { failedRequests: [{ path: `/api?key=${SECRET}` }] },
    });
    expect(response.status).toBe(200);
    const entries = await unzip(new Uint8Array(await response.arrayBuffer()));
    const paths = entries.map((entry) => entry.path);
    expect(paths).toContain("report.json");
    expect(paths).toContain("snapshot.json");
    expect(paths).toContain("client.json");
    expect(paths).toContain("project/project.json");
    expect(paths.filter((path) => path.endsWith("/events.jsonl")).length).toBe(
      2,
    );

    const texts = entries.map((entry) => new TextDecoder().decode(entry.data));
    const everything = texts.join("\n");
    expect(everything).toContain("[secret removed]");
    expect(everything).toContain("The coder printed [secret removed]");
    for (const text of texts) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(JSON.stringify(SECRET).slice(1, -1));
    }
  } finally {
    await core.close();
  }
});

test("the project snapshot names each run of the project and the coordinator's first", async () => {
  const projectId = `sb-diag-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const record: ProjectRecord = {
    projectId,
    tenantId: TENANT_ID,
    title: "Snapshot",
    status: "active",
    shippedAt: null,
    profile: null,
    createdAt: now,
    updatedAt: now,
  };
  const core = openCore({ dbPath: ":memory:" });
  const { dir, call } = await fixture(core, record);
  try {
    await Project.open(projectId, projectRoot(dir, projectId), core, {
      tenantId: TENANT_ID,
      workspaceId: TENANT_ID,
      principal: SINGLE_USER.id,
    });
    const response = await call(`/projects/${projectId}/diagnostics`);
    expect(response.status).toBe(200);
    const snapshot = (await response.json()) as {
      tenantId: string;
      project: {
        projectId: string;
        coordinatorRunId: string | null;
        runs: { runId: string; director: string }[];
      };
    };
    expect(snapshot.tenantId).toBe(TENANT_ID);
    expect(snapshot.project.projectId).toBe(projectId);
    expect(snapshot.project.coordinatorRunId).not.toBeNull();
    expect(snapshot.project.runs[0]?.runId).toBe(
      snapshot.project.coordinatorRunId ?? "",
    );
    expect(JSON.stringify(snapshot)).not.toContain(SECRET);
  } finally {
    await core.close();
  }
});

test("outside a project the debug bundle holds the report, the snapshot and what the interface saw", async () => {
  const core = openCore({ dbPath: ":memory:" });
  const { call } = await fixture(core);
  try {
    const response = await call("/diagnostics/bundle", {
      report: {
        openedAt: new Date().toISOString(),
        expected: "Settings to save",
        happened: `It showed ${SECRET}`,
      },
      client: {},
    });
    expect(response.status).toBe(200);
    const entries = await unzip(new Uint8Array(await response.arrayBuffer()));
    expect(entries.map((entry) => entry.path).sort()).toEqual([
      "README.md",
      "client.json",
      "report.json",
      "snapshot.json",
    ]);
    for (const entry of entries)
      expect(new TextDecoder().decode(entry.data)).not.toContain(SECRET);
  } finally {
    await core.close();
  }
});

test("the snapshot lists each installed plugin with its version, and no ready-made plan", async () => {
  const core = openCore({ dbPath: ":memory:" });
  const { call } = await fixture(core);
  try {
    const response = await call("/diagnostics");
    const { plugins } = (await response.json()) as {
      plugins: { handle: string; version: string | null }[];
    };
    const installed = (await readdir(PLUGINS_FOLDER, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(plugins.map((plugin) => plugin.handle).sort()).toEqual(
      installed.sort(),
    );
    for (const plugin of plugins) expect(plugin.version).not.toBeNull();
  } finally {
    await core.close();
  }
});

test("a project's private value written in its run log does not reach the bundle", async () => {
  const projectId = `sb-diag-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const link = "https://claim.example.test/keep?token=7f3a9c2e";
  const record: ProjectRecord = {
    projectId,
    tenantId: TENANT_ID,
    title: "Private",
    status: "active",
    shippedAt: null,
    profile: null,
    createdAt: now,
    updatedAt: now,
  };
  const core = openCore({ dbPath: ":memory:" });
  const { dir, call } = await fixture(core, record);
  try {
    const project = await Project.open(
      projectId,
      projectRoot(dir, projectId),
      core,
      {
        tenantId: TENANT_ID,
        workspaceId: TENANT_ID,
        principal: SINGLE_USER.id,
      },
    );
    await project.record({
      type: "values.saved",
      values: { "site.claimUrl": { link, until: now } },
    });
    await project.recordShellDone("shell-1", `open "${link}"`, link, 0);

    const response = await call(`/projects/${projectId}/diagnostics/bundle`, {
      report: { openedAt: now, expected: "", happened: "" },
      client: {},
    });
    expect(response.status).toBe(200);
    const entries = await unzip(new Uint8Array(await response.arrayBuffer()));
    expect(entries.some((entry) => entry.path.endsWith("/events.jsonl"))).toBe(
      true,
    );
    for (const entry of entries)
      expect(new TextDecoder().decode(entry.data)).not.toContain(link);
  } finally {
    await core.close();
  }
});

test("a declared public value named like a token is read whole while private values are scrubbed", async () => {
  const projectId = `sb-diag-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const keep = "https://claim.example.test/keep?ticket=91c0d7aa";
  const claim = "https://claim.example.test/site?ticket=4be21f0c";
  const tokens = {
    quick: {
      color: { primary: { $type: "color", $value: "#3355ff" } },
      $extensions: { dark: true, scale: 1000 },
    },
  };
  const record: ProjectRecord = {
    projectId,
    tenantId: TENANT_ID,
    title: "Tokens",
    status: "active",
    shippedAt: null,
    profile: null,
    createdAt: now,
    updatedAt: now,
  };
  const core = openCore({ dbPath: ":memory:" });
  const { dir, call } = await fixture(core, record);
  try {
    const project = await Project.open(
      projectId,
      projectRoot(dir, projectId),
      core,
      {
        tenantId: TENANT_ID,
        workspaceId: TENANT_ID,
        principal: SINGLE_USER.id,
      },
    );
    await project.record({
      type: "values.saved",
      values: {
        "design.tokens": tokens,
        "publish.keep": { link: keep, until: now, place: "Cloudflare" },
        "site.claimUrl": claim,
      },
    });
    await project.recordShellDone("shell-1", `open ${keep}`, claim, 0);

    const snapshot = await call(`/projects/${projectId}/diagnostics`);
    expect(snapshot.status).toBe(200);
    expect(await snapshot.text()).toContain('"enabled":true');

    const bundle = await call(`/projects/${projectId}/diagnostics/bundle`, {
      report: { openedAt: now, expected: "", happened: "" },
      client: {},
    });
    expect(bundle.status).toBe(200);
    const texts = (await unzip(new Uint8Array(await bundle.arrayBuffer()))).map(
      (entry) => new TextDecoder().decode(entry.data),
    );
    expect(texts.join("\n")).toContain(JSON.stringify(tokens));
    for (const text of texts) {
      expect(text).not.toContain(keep);
      expect(text).not.toContain(claim);
    }
  } finally {
    await core.close();
  }
});

test("a member reads the snapshot but may not pack a debug bundle", async () => {
  const core = openCore({ dbPath: ":memory:" });
  const { call } = await fixture(core, undefined, "member");
  try {
    expect((await call("/diagnostics")).status).toBe(200);
    const response = await call("/diagnostics/bundle", {
      report: {
        openedAt: new Date().toISOString(),
        expected: "",
        happened: "",
      },
      client: {},
    });
    expect(response.status).toBe(403);
  } finally {
    await core.close();
  }
});
