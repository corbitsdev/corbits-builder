import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  collectDeltaText,
  exchangeBootToken,
  EXPECTED_REPLY,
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

const MATERIAL_TEXT = "Smoke E2E material body\n";

type SuiteContext = {
  builder?: ServerHandle;
  fakeLlm?: FakeLlmHandle;
  cookie: string;
  tenantId: string;
  projectId: string;
  runId: string;
};

async function runAuthBoundaryTest(ctx: SuiteContext): Promise<void> {
  const builder = ctx.builder;
  if (!builder) throw new Error("Builder server did not start.");
  expect(
    (await fetch(`${builder.baseUrl}/api/tenants/x/projects`)).status,
  ).toBe(401);
  expect(
    (
      await fetch(`${builder.baseUrl}/api/auth/sign-out`, {
        method: "POST",
        headers: { origin: "https://evil.example" },
      })
    ).status,
  ).toBe(403);

  ctx.cookie = await exchangeBootToken(builder);
  expect(
    (
      await fetch(
        `${builder.baseUrl}/api/auth/get-session?local_token=${builder.bootToken}`,
      )
    ).status,
  ).toBe(403);

  const wsRes = await postJson(
    `${builder.baseUrl}/api/workspaces`,
    ctx.cookie,
    { name: `E2E Smoke ${crypto.randomUUID().slice(0, 8)}` },
  );
  expect(wsRes.status).toBe(200);
  ctx.tenantId = ((await wsRes.json()) as { id: string }).id;
  expect(ctx.tenantId.startsWith("ws-")).toBe(true);
}

async function runProviderAndSseTurnTest(ctx: SuiteContext): Promise<void> {
  const { builder, fakeLlm, cookie, tenantId } = ctx;
  if (!builder || !fakeLlm) throw new Error("Test servers did not start.");

  const probe = await postJson(
    `${builder.baseUrl}/api/tenants/${tenantId}/settings/providers/test`,
    cookie,
    {
      plugin: "openai-compatible",
      baseURL: fakeLlm.baseUrl,
      keyless: true,
    },
  );
  expect(probe.status).toBe(200);
  expect(await probe.json()).toEqual({ status: "connected" });

  const createProvider = await postJson(
    `${builder.baseUrl}/api/tenants/${tenantId}/settings/custom-providers`,
    cookie,
    {
      name: "Smoke Local LLM",
      connection: {
        api: "openai-compatible",
        baseURL: fakeLlm.baseUrl,
        keyless: true,
      },
      models: [
        {
          id: FAKE_MODEL_ID,
          label: "Smoke Model",
          contextWindow: 32_000,
          maxOutputTokens: 2048,
        },
      ],
    },
  );
  expect(createProvider.status).toBe(200);

  const catalogRes = await fetch(
    `${builder.baseUrl}/api/tenants/${tenantId}/catalog/providers`,
    { headers: { cookie } },
  );
  expect(catalogRes.status).toBe(200);
  expect(
    ((await catalogRes.json()) as { data: { baseURL: string }[] }).data.some(
      (row) => row.baseURL === fakeLlm.baseUrl,
    ),
  ).toBe(true);

  ctx.projectId = `p-e2e-${crypto.randomUUID().slice(0, 8)}`;
  ctx.runId = `run-${ctx.projectId}`;
  const createProject = await postJson(
    `${builder.baseUrl}/api/tenants/${tenantId}/projects/${ctx.projectId}/mutations`,
    cookie,
    {
      mutationId: crypto.randomUUID(),
      command: "create_project",
      payload: { title: "Smoke E2E Project" },
    },
  );
  expect(createProject.status).toBe(200);

  const sseController = new AbortController();
  const ssePromise = fetch(
    `${builder.baseUrl}/api/tenants/${tenantId}/workflows/runs/${ctx.runId}/stream`,
    {
      headers: { cookie, accept: "text/event-stream" },
      signal: sseController.signal,
    },
  );
  const deltaPromise = collectDeltaText(
    ssePromise,
    EXPECTED_REPLY,
    sseController,
  );
  await Bun.sleep(50);
  const mailRes = await postJson(
    `${builder.baseUrl}/api/tenants/${tenantId}/workflows/runs/${ctx.runId}/mail`,
    cookie,
    {
      content: "Say hello from smoke E2E",
    },
  );
  expect(mailRes.status).toBe(202);
  expect(await deltaPromise).toBe(EXPECTED_REPLY);
  expect(fakeLlm.requests()).toBeGreaterThanOrEqual(1);

  await waitForRunIdle(builder.baseUrl, cookie, tenantId, ctx.runId);
  const historyRes = await fetch(
    `${builder.baseUrl}/api/tenants/${tenantId}/projects/${ctx.projectId}/conversation/events`,
    {
      headers: { cookie },
    },
  );
  expect(historyRes.status).toBe(200);
  const history = (await historyRes.json()) as {
    turns: { role: string; text: string }[];
  };
  expect(
    history.turns.some(
      (turn) => turn.role === "assistant" && turn.text.includes(EXPECTED_REPLY),
    ),
  ).toBe(true);
}

async function runMaterialAndZipExportTest(ctx: SuiteContext): Promise<void> {
  const { builder, cookie, tenantId, projectId, runId } = ctx;
  if (!builder) throw new Error("Builder server did not start.");
  const form = new FormData();
  form.append(
    "file",
    new File([MATERIAL_TEXT], "brief.txt", { type: "text/plain" }),
  );
  form.append("message", "Attached brief for smoke export.");

  const upload = await fetch(
    `${builder.baseUrl}/api/tenants/${tenantId}/projects/${projectId}/materials`,
    {
      method: "POST",
      headers: { cookie },
      body: form,
    },
  );
  expect(upload.status).toBe(200);
  const uploaded = (await upload.json()) as {
    materials: { artifactId: string; kind: string }[];
  };
  expect(uploaded.materials.length).toBe(1);
  expect(uploaded.materials[0]?.kind).toBe("material");
  await waitForRunIdle(builder.baseUrl, cookie, tenantId, runId);

  const jsonExport = await fetch(
    `${builder.baseUrl}/api/tenants/${tenantId}/projects/${projectId}/export`,
    { headers: { cookie } },
  );
  expect(jsonExport.status).toBe(200);
  const exported = (await jsonExport.json()) as {
    materials?: { title: string }[];
  };
  expect(exported.materials?.some((item) => item.title === "brief.txt")).toBe(
    true,
  );
  const zipExport = await fetch(
    `${builder.baseUrl}/api/tenants/${tenantId}/projects/${projectId}/export/archive`,
    { headers: { cookie } },
  );
  expect(zipExport.status).toBe(200);
  expect(zipExport.headers.get("content-type")).toContain("application/zip");
  const zipBytes = new Uint8Array(await zipExport.arrayBuffer());
  expect(zipBytes.byteLength).toBeGreaterThan(22);

  const entries = readZipEntries(zipBytes);
  expect(entries.has("project.json")).toBe(true);
  expect(
    new TextDecoder().decode(entries.get("planning/materials/brief.txt")),
  ).toBe(MATERIAL_TEXT);
}

async function runSecretsIsolationTest(ctx: SuiteContext): Promise<void> {
  const { builder, cookie, tenantId } = ctx;
  if (!builder) throw new Error("Builder server did not start.");
  const createRes = await postJson(
    `${builder.baseUrl}/api/tenants/${tenantId}/user-secrets`,
    cookie,
    {
      name: "SMOKE_API_KEY",
      description: "Smoke E2E live-app secret",
      value: "sk-smoke-secret-value-1234",
      allowedHost: "api.example.com",
    },
  );
  expect(createRes.status).toBe(201);
  const created = (await createRes.json()) as {
    id: string;
    allowedHost: string | null;
    value?: string;
  };
  expect(created.allowedHost).toBe("api.example.com");
  expect(created.value).toBeUndefined();

  const credUrl = `${builder.baseUrl}/api/tenants/${tenantId}/credentials/${created.id}`;
  expect((await fetch(credUrl, { headers: { cookie } })).status).toBe(404);
  expect(
    (
      await fetch(credUrl, {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ status: "revoked" }),
      })
    ).status,
  ).toBe(404);
  expect(
    (await fetch(credUrl, { method: "DELETE", headers: { cookie } })).status,
  ).toBe(404);

  expect(
    (
      await fetch(
        `${builder.baseUrl}/api/tenants/${tenantId}/user-secrets/${created.id}`,
        { method: "DELETE", headers: { cookie } },
      )
    ).status,
  ).toBe(204);
  const listRes = await fetch(
    `${builder.baseUrl}/api/tenants/${tenantId}/user-secrets`,
    { headers: { cookie } },
  );
  expect(listRes.status).toBe(200);
  expect(
    ((await listRes.json()) as { secrets: { id: string }[] }).secrets.some(
      (item) => item.id === created.id,
    ),
  ).toBe(false);
}

describe("Builder E2E smoke suite", () => {
  const ctx: SuiteContext = {
    cookie: "",
    tenantId: "",
    projectId: "",
    runId: "",
  };
  beforeAll(async () => {
    ctx.fakeLlm = startFakeLlmServer();
    ctx.builder = await startBuilderServer();
  });
  afterAll(async () => {
    if (ctx.builder && ctx.cookie && ctx.tenantId && ctx.projectId) {
      await fetch(
        `${ctx.builder.baseUrl}/api/tenants/${ctx.tenantId}/projects/${ctx.projectId}/archive`,
        {
          method: "POST",
          headers: { cookie: ctx.cookie },
        },
      ).catch(() => {});
    }
    await stopBuilderServer(ctx.builder);
    if (ctx.fakeLlm) await ctx.fakeLlm.server.stop(true);
  });
  test("1. Single-user boot-token, CSRF & auth boundaries", () =>
    runAuthBoundaryTest(ctx));
  test("2. Provider registration + live SSE project turn", () =>
    runProviderAndSseTurnTest(ctx));
  test("3. Material upload & ZIP export", () =>
    runMaterialAndZipExportTest(ctx));
  test("4. Unified Secrets & isolation", () => runSecretsIsolationTest(ctx));
});
