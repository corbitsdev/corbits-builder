import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  exchangeBootToken,
  FAKE_MODEL_ID,
  postJson,
  readZipEntries,
  startBuilderServer,
  startFakeLlmServer,
  stopBuilderServer,
  waitForRunIdle,
  type FakeLlmHandle,
  type ServerHandle,
} from "./harness.ts";

type PluginRow = {
  plugin: string;
  enabled: boolean;
  saved: { value: Record<string, unknown> | null; version: number };
};

type FlowContext = {
  builder?: ServerHandle;
  fakeLlm?: FakeLlmHandle;
  cookie: string;
  tenantId: string;
};

async function readPlugins(
  baseUrl: string,
  cookie: string,
  tenantId: string,
): Promise<PluginRow[]> {
  const res = await fetch(
    `${baseUrl}/api/tenants/${tenantId}/settings/plugins`,
    { headers: { cookie } },
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { plugins: PluginRow[] }).plugins;
}

async function runPluginSettingsFlow(ctx: FlowContext): Promise<void> {
  const { builder, cookie, tenantId } = ctx;
  if (!builder) throw new Error("Builder server did not start.");

  const initial = await readPlugins(builder.baseUrl, cookie, tenantId);
  const searchInitial = initial.find((row) => row.plugin === "search");
  expect(searchInitial).toBeDefined();
  expect(searchInitial?.enabled).toBe(true);
  expect(searchInitial?.saved.version).toBe(0);

  const disableRes = await postJson(
    `${builder.baseUrl}/api/tenants/${tenantId}/settings/tenant/save`,
    cookie,
    {
      fields: {
        plugins: { search: { value: { enabled: false }, baseVersion: 0 } },
      },
    },
  );
  expect(disableRes.status).toBe(200);
  expect(
    ((await disableRes.json()) as { conflicts: unknown[] }).conflicts,
  ).toEqual([]);

  const afterDisable = (
    await readPlugins(builder.baseUrl, cookie, tenantId)
  ).find((row) => row.plugin === "search");
  expect(afterDisable?.saved.version).toBe(1);
  expect(afterDisable?.saved.value?.["enabled"]).toBe(false);

  const enableRes = await postJson(
    `${builder.baseUrl}/api/tenants/${tenantId}/settings/tenant/save`,
    cookie,
    {
      fields: {
        plugins: { search: { value: { enabled: true }, baseVersion: 1 } },
      },
    },
  );
  expect(enableRes.status).toBe(200);

  const afterEnable = (
    await readPlugins(builder.baseUrl, cookie, tenantId)
  ).find((row) => row.plugin === "search");
  expect(afterEnable?.saved.version).toBe(2);
  expect(afterEnable?.saved.value?.["enabled"]).toBe(true);
}

async function runProjectLifecycleFlow(ctx: FlowContext): Promise<void> {
  const { builder, fakeLlm, cookie, tenantId } = ctx;
  if (!builder || !fakeLlm) throw new Error("Test servers did not start.");

  const providerRes = await postJson(
    `${builder.baseUrl}/api/tenants/${tenantId}/settings/custom-providers`,
    cookie,
    {
      name: "Lifecycle Local LLM",
      connection: {
        api: "openai-compatible",
        baseURL: fakeLlm.baseUrl,
        keyless: true,
      },
      models: [
        {
          id: FAKE_MODEL_ID,
          label: "Lifecycle Model",
          contextWindow: 32_000,
          maxOutputTokens: 2048,
        },
      ],
    },
  );
  expect(providerRes.status).toBe(200);

  const projectId = `p-life-${crypto.randomUUID().slice(0, 8)}`;
  const runId = `run-${projectId}`;
  const projectUrl = `${builder.baseUrl}/api/tenants/${tenantId}/projects/${projectId}`;

  const createRes = await postJson(`${projectUrl}/mutations`, cookie, {
    mutationId: crypto.randomUUID(),
    command: "create_project",
    payload: { title: "Initial Lifecycle Title" },
  });
  expect(createRes.status).toBe(200);

  const form = new FormData();
  form.append(
    "file",
    new File(["Lifecycle planning note\n"], "notes.txt", {
      type: "text/plain",
    }),
  );
  const uploadRes = await fetch(`${projectUrl}/materials`, {
    method: "POST",
    headers: { cookie },
    body: form,
  });
  expect(uploadRes.status).toBe(200);
  await waitForRunIdle(builder.baseUrl, cookie, tenantId, runId);

  const renameRes = await postJson(`${projectUrl}/mutations`, cookie, {
    mutationId: crypto.randomUUID(),
    command: "rename_project",
    payload: { title: "Renamed Lifecycle Project" },
  });
  expect(renameRes.status).toBe(200);

  const afterRename = (await (
    await fetch(projectUrl, { headers: { cookie } })
  ).json()) as { title: string; status: string };
  expect(afterRename.title).toBe("Renamed Lifecycle Project");
  expect(afterRename.status).toBe("active");

  const planningJsonRes = await fetch(
    `${projectUrl}/export?sections=planning`,
    { headers: { cookie } },
  );
  expect(planningJsonRes.status).toBe(200);
  const planningExport = (await planningJsonRes.json()) as {
    title: string;
    materials: { title: string }[];
  };
  expect(planningExport.title).toBe("Renamed Lifecycle Project");
  expect(
    planningExport.materials.some((item) => item.title === "notes.txt"),
  ).toBe(true);

  const planningZipRes = await fetch(
    `${projectUrl}/export/archive?sections=planning`,
    { headers: { cookie } },
  );
  expect(planningZipRes.status).toBe(200);
  const zipEntries = readZipEntries(
    new Uint8Array(await planningZipRes.arrayBuffer()),
  );
  expect(zipEntries.has("project.json")).toBe(true);
  expect(
    new TextDecoder().decode(zipEntries.get("planning/materials/notes.txt")),
  ).toBe("Lifecycle planning note\n");

  const archiveRes = await fetch(`${projectUrl}/archive`, {
    method: "POST",
    headers: { cookie },
  });
  expect(archiveRes.status).toBe(200);
  const archived = (await (
    await fetch(projectUrl, { headers: { cookie } })
  ).json()) as { status: string; coordinatorRunId: string | null };
  expect(archived.status).toBe("archived");
  expect(archived.coordinatorRunId).toBeNull();

  const restoreRes = await fetch(`${projectUrl}/restore`, {
    method: "POST",
    headers: { cookie },
  });
  expect(restoreRes.status).toBe(200);
  const restored = (await (
    await fetch(projectUrl, { headers: { cookie } })
  ).json()) as { status: string; coordinatorRunId: string | null };
  expect(restored.status).toBe("active");
  expect(restored.coordinatorRunId).toBe(runId);
}

async function runSessionRevocationFlow(ctx: FlowContext): Promise<void> {
  const { builder, cookie, tenantId } = ctx;
  if (!builder) throw new Error("Builder server did not start.");

  const beforeSignOut = await fetch(`${builder.baseUrl}/api/workspaces`, {
    headers: { cookie },
  });
  expect(beforeSignOut.status).toBe(200);
  const workspaces = (await beforeSignOut.json()) as { data: { id: string }[] };
  expect(workspaces.data.some((ws) => ws.id === tenantId)).toBe(true);

  const signOut = await fetch(`${builder.baseUrl}/api/auth/sign-out`, {
    method: "POST",
    headers: { cookie },
  });
  expect(signOut.status).toBe(200);

  const afterSignOut = await fetch(`${builder.baseUrl}/api/workspaces`, {
    headers: { cookie },
  });
  expect(afterSignOut.status).toBe(401);
}

describe("Builder E2E core flows", () => {
  const ctx: FlowContext = { cookie: "", tenantId: "" };
  beforeAll(async () => {
    ctx.fakeLlm = startFakeLlmServer();
    ctx.builder = await startBuilderServer();
    ctx.cookie = await exchangeBootToken(ctx.builder);
    const wsRes = await postJson(
      `${ctx.builder.baseUrl}/api/workspaces`,
      ctx.cookie,
      {
        name: `E2E Flows ${crypto.randomUUID().slice(0, 8)}`,
      },
    );
    expect(wsRes.status).toBe(200);
    ctx.tenantId = ((await wsRes.json()) as { id: string }).id;
  });
  afterAll(async () => {
    await stopBuilderServer(ctx.builder);
    if (ctx.fakeLlm) await ctx.fakeLlm.server.stop(true);
  });
  test("1. Settings & built-in Search plugin toggle persistence", () =>
    runPluginSettingsFlow(ctx));
  test("2. Project lifecycle: rename, section-filtered export, archive, restore", () =>
    runProjectLifecycleFlow(ctx));
  test("3. Session authorization & sign-out revocation", () =>
    runSessionRevocationFlow(ctx));
});
