import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { SQL } from "bun";
import { readEnv } from "../../apps/server/src/db/environment.ts";

const REPO_ROOT = resolve(import.meta.dir, "..", "..");
const DEFAULT_DB_URL = "postgres://builder:builder@127.0.0.1:5435/builder";
const FAKE_MODEL_ID = "smoke-model";
const FAKE_DELTAS = ["Hello ", "from smoke E2E!"] as const;
const EXPECTED_REPLY = FAKE_DELTAS.join("");
const MATERIAL_TEXT = "Smoke E2E material body\n";

type EphemeralDb = { name: string; url: string; adminUrl: string };
type ServerHandle = {
  proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  baseUrl: string;
  bootToken: string;
  dataDir: string;
  db: EphemeralDb;
};
type FakeLlmHandle = { server: ReturnType<typeof Bun.serve>; baseUrl: string; requests: () => number };
type SuiteContext = {
  builder?: ServerHandle;
  fakeLlm?: FakeLlmHandle;
  cookie: string;
  tenantId: string;
  projectId: string;
  runId: string;
};

async function timeoutAfter(ms: number): Promise<"timeout"> {
  await Bun.sleep(ms);
  return "timeout";
}

async function reservePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const port = probe.port;
  await probe.stop(true);
  if (port === undefined) throw new Error("Failed to reserve ephemeral loopback port.");
  return port;
}

async function createEphemeralDb(): Promise<EphemeralDb> {
  const base = new URL(readEnv("DATABASE_URL") ?? DEFAULT_DB_URL);
  const name = `builder_e2e_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const adminUrl = new URL(base.toString());
  adminUrl.pathname = "/postgres";
  const dbUrl = new URL(base.toString());
  dbUrl.pathname = `/${name}`;
  const admin = new SQL(adminUrl.toString());
  try { await admin.unsafe(`CREATE DATABASE "${name}"`); } finally { await admin.close(); }
  return { name, url: dbUrl.toString(), adminUrl: adminUrl.toString() };
}

async function dropEphemeralDb(db: EphemeralDb): Promise<void> {
  const admin = new SQL(db.adminUrl);
  try { await admin.unsafe(`DROP DATABASE IF EXISTS "${db.name}" WITH (FORCE)`); } finally { await admin.close(); }
}

function buildSseCompletionBody(): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const created = Math.floor(Date.now() / 1000);
  const id = `chatcmpl-smoke-${crypto.randomUUID().slice(0, 8)}`;
  const chunks = [
    ...FAKE_DELTAS.map((content, index) => ({
      id, object: "chat.completion.chunk", created, model: FAKE_MODEL_ID,
      choices: [{ index: 0, delta: index === 0 ? { role: "assistant", content } : { content }, finish_reason: null }],
    })),
    {
      id, object: "chat.completion.chunk", created, model: FAKE_MODEL_ID,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 16, completion_tokens: 6, total_tokens: 22 },
    },
  ];
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
}

function startFakeLlmServer(): FakeLlmHandle {
  let count = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (request.method === "GET" && pathname === "/v1/models") {
        return Response.json({ object: "list", data: [{ id: FAKE_MODEL_ID, object: "model" }] });
      }
      if (request.method === "POST" && pathname === "/v1/chat/completions") {
        count += 1;
        return new Response(buildSseCompletionBody(), {
          status: 200,
          headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
        });
      }
      return new Response("Not Found", { status: 404 });
    },
  });
  return { server, baseUrl: `http://127.0.0.1:${String(server.port)}/v1`, requests: () => count };
}

function childEnv(port: number, filesPort: number, dataDir: string, databaseUrl: string): Record<string, string> {
  return {
    PATH: readEnv("PATH") ?? "/usr/local/bin:/usr/bin:/bin", HOME: readEnv("HOME") ?? tmpdir(),
    TMPDIR: readEnv("TMPDIR") ?? tmpdir(), HOST: "127.0.0.1", PORT: String(port), FILES_PORT: String(filesPort),
    SERVER_PUBLIC_URL: `http://127.0.0.1:${String(port)}`, BUILDER_SINGLE_USER: "1",
    BUILDER_DATA: dataDir, DATABASE_URL: databaseUrl,
  };
}

async function readBootToken(stdout: ReadableStream<Uint8Array>, stderrRef: () => string): Promise<string> {
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + 10_000;
  try {
    while (Date.now() < deadline) {
      const next = await Promise.race([reader.read(), timeoutAfter(Math.max(50, deadline - Date.now()))]);
      if (next === "timeout" || next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
      const match = /\?local_token=([0-9a-f]+)/i.exec(buffer);
      if (match?.[1] !== undefined) return match[1];
    }
    throw new Error(`Timed out waiting for local_token. stdout=${buffer} stderr=${stderrRef()}`);
  } finally {
    reader.releaseLock();
  }
}

async function startBuilderServer(): Promise<ServerHandle> {
  const [port, filesPort, dataDir, db] = await Promise.all([
    reservePort(),
    reservePort(),
    mkdtemp(join(tmpdir(), "builder-e2e-")),
    createEphemeralDb(),
  ]);
  const proc = Bun.spawn(["bun", "--conditions=intx-src", "run", "apps/server/src/main.ts"], {
    cwd: REPO_ROOT,
    env: childEnv(port, filesPort, dataDir, db.url),
    stdout: "pipe",
    stderr: "pipe",
  });
  let stderrText = "";
  void (async () => {
    const reader = proc.stderr.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        stderrText += decoder.decode(chunk.value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  })();
  try {
    const bootToken = await readBootToken(proc.stdout, () => stderrText);
    return { proc, baseUrl: `http://127.0.0.1:${String(port)}`, bootToken, dataDir, db };
  } catch (cause) {
    proc.kill("SIGKILL");
    await rm(dataDir, { recursive: true, force: true });
    await dropEphemeralDb(db);
    throw cause;
  }
}

async function stopBuilderServer(handle: ServerHandle | undefined): Promise<void> {
  if (!handle) return;
  try {
    handle.proc.kill("SIGTERM");
    if ((await Promise.race([handle.proc.exited, timeoutAfter(3000)])) === "timeout") {
      handle.proc.kill("SIGKILL");
      await handle.proc.exited;
    }
  } finally {
    await rm(handle.dataDir, { recursive: true, force: true });
    await dropEphemeralDb(handle.db);
  }
}

function parseSseFrames(raw: string): { frames: { event: string; data: string }[]; remainder: string } {
  const parts = raw.split("\n\n");
  const remainder = parts.pop() ?? "";
  const frames: { event: string; data: string }[] = [];
  for (const block of parts) {
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) frames.push({ event, data: dataLines.join("\n") });
  }
  return { frames, remainder };
}

async function waitForRunIdle(baseUrl: string, cookie: string, tenantId: string, runId: string): Promise<void> {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/tenants/${tenantId}/workflows/runs/${runId}/steps`, { headers: { cookie } });
    if (res.ok) {
      const body = (await res.json()) as { status?: string; error?: string };
      if (body.status === "idle") return;
      if (body.status === "failed") throw new Error(`Run failed: ${body.error ?? "unknown error"}`);
    }
    await Bun.sleep(40);
  }
  throw new Error(`Timed out waiting for run ${runId} to settle to idle.`);
}

async function collectDeltaText(
  responsePromise: Promise<Response>,
  expectedText: string,
  controller: AbortController,
): Promise<string> {
  const response = await responsePromise;
  expect(response.status).toBe(200);
  if (!response.body) throw new Error("SSE response had no body.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";
  const deadline = Date.now() + 8000;
  try {
    while (Date.now() < deadline && accumulated !== expectedText) {
      const next = await Promise.race([reader.read(), timeoutAfter(Math.max(50, deadline - Date.now()))]);
      if (next === "timeout" || next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
      const parsed = parseSseFrames(buffer);
      buffer = parsed.remainder;
      for (const frame of parsed.frames) {
        if (frame.event !== "run") continue;
        const payload = JSON.parse(frame.data) as { type?: string; text?: string };
        if (payload.type === "message.delta" && typeof payload.text === "string") accumulated += payload.text;
      }
    }
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
  }
  return accumulated;
}

function readZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65_557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error("Invalid ZIP: missing end of central directory.");
  const total = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries = new Map<string, Uint8Array>();
  for (let n = 0; n < total; n += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error("Invalid ZIP central directory entry.");
    const method = view.getUint16(offset + 10, true);
    const compSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
    const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const raw = bytes.subarray(dataStart, dataStart + compSize);
    entries.set(name, method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw);
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function postJson(url: string, cookie: string, body: unknown): Promise<Response> {
  return fetch(url, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });
}

async function runAuthBoundaryTest(ctx: SuiteContext): Promise<void> {
  const builder = ctx.builder;
  if (!builder) throw new Error("Builder server did not start.");
  expect((await fetch(`${builder.baseUrl}/api/tenants/x/projects`)).status).toBe(401);
  expect((await fetch(`${builder.baseUrl}/api/auth/sign-out`, { method: "POST", headers: { origin: "https://evil.example" } })).status).toBe(403);

  const exchange = await fetch(`${builder.baseUrl}/api/auth/get-session?local_token=${builder.bootToken}`);
  expect(exchange.status).toBe(200);
  const setCookie = exchange.headers.get("set-cookie") ?? "";
  expect(setCookie).toContain("builder_local_session=");
  expect(setCookie.toLowerCase()).toContain("httponly");
  ctx.cookie = setCookie.split(";")[0] ?? "";
  expect((await fetch(`${builder.baseUrl}/api/auth/get-session?local_token=${builder.bootToken}`)).status).toBe(403);

  const wsRes = await postJson(`${builder.baseUrl}/api/workspaces`, ctx.cookie, { name: `E2E Smoke ${crypto.randomUUID().slice(0, 8)}` });
  expect(wsRes.status).toBe(200);
  ctx.tenantId = ((await wsRes.json()) as { id: string }).id;
  expect(ctx.tenantId.startsWith("ws-")).toBe(true);
}

async function runProviderAndSseTurnTest(ctx: SuiteContext): Promise<void> {
  const { builder, fakeLlm, cookie, tenantId } = ctx;
  if (!builder || !fakeLlm) throw new Error("Test servers did not start.");

  const probe = await postJson(`${builder.baseUrl}/api/tenants/${tenantId}/settings/providers/test`, cookie, {
    plugin: "openai-compatible", baseURL: fakeLlm.baseUrl, keyless: true,
  });
  expect(probe.status).toBe(200);
  expect(await probe.json()).toEqual({ status: "connected" });

  const createProvider = await postJson(`${builder.baseUrl}/api/tenants/${tenantId}/settings/custom-providers`, cookie, {
    name: "Smoke Local LLM",
    connection: { api: "openai-compatible", baseURL: fakeLlm.baseUrl, keyless: true },
    models: [{ id: FAKE_MODEL_ID, label: "Smoke Model", contextWindow: 32_000, maxOutputTokens: 2048 }],
  });
  expect(createProvider.status).toBe(200);

  const catalogRes = await fetch(`${builder.baseUrl}/api/tenants/${tenantId}/catalog/providers`, { headers: { cookie } });
  expect(catalogRes.status).toBe(200);
  expect(((await catalogRes.json()) as { data: { baseURL: string }[] }).data.some((row) => row.baseURL === fakeLlm.baseUrl)).toBe(true);

  ctx.projectId = `p-e2e-${crypto.randomUUID().slice(0, 8)}`;
  ctx.runId = `run-${ctx.projectId}`;
  const createProject = await postJson(`${builder.baseUrl}/api/tenants/${tenantId}/projects/${ctx.projectId}/mutations`, cookie, {
    mutationId: crypto.randomUUID(), command: "create_project", payload: { title: "Smoke E2E Project" },
  });
  expect(createProject.status).toBe(200);

  const sseController = new AbortController();
  const ssePromise = fetch(`${builder.baseUrl}/api/tenants/${tenantId}/workflows/runs/${ctx.runId}/stream`, {
    headers: { cookie, accept: "text/event-stream" }, signal: sseController.signal,
  });
  const deltaPromise = collectDeltaText(ssePromise, EXPECTED_REPLY, sseController);
  await Bun.sleep(50);
  const mailRes = await postJson(`${builder.baseUrl}/api/tenants/${tenantId}/workflows/runs/${ctx.runId}/mail`, cookie, {
    content: "Say hello from smoke E2E",
  });
  expect(mailRes.status).toBe(202);
  expect(await deltaPromise).toBe(EXPECTED_REPLY);
  expect(fakeLlm.requests()).toBeGreaterThanOrEqual(1);

  await waitForRunIdle(builder.baseUrl, cookie, tenantId, ctx.runId);
  const historyRes = await fetch(`${builder.baseUrl}/api/tenants/${tenantId}/projects/${ctx.projectId}/conversation/events`, {
    headers: { cookie },
  });
  expect(historyRes.status).toBe(200);
  const history = (await historyRes.json()) as { turns: { role: string; text: string }[] };
  expect(history.turns.some((turn) => turn.role === "assistant" && turn.text.includes(EXPECTED_REPLY))).toBe(true);
}

async function runMaterialAndZipExportTest(ctx: SuiteContext): Promise<void> {
  const { builder, cookie, tenantId, projectId, runId } = ctx;
  if (!builder) throw new Error("Builder server did not start.");
  const form = new FormData();
  form.append("file", new File([MATERIAL_TEXT], "brief.txt", { type: "text/plain" }));
  form.append("message", "Attached brief for smoke export.");

  const upload = await fetch(`${builder.baseUrl}/api/tenants/${tenantId}/projects/${projectId}/materials`, {
    method: "POST", headers: { cookie }, body: form,
  });
  expect(upload.status).toBe(200);
  const uploaded = (await upload.json()) as { materials: { artifactId: string; kind: string }[] };
  expect(uploaded.materials.length).toBe(1);
  expect(uploaded.materials[0]?.kind).toBe("material");
  await waitForRunIdle(builder.baseUrl, cookie, tenantId, runId);

  const jsonExport = await fetch(`${builder.baseUrl}/api/tenants/${tenantId}/projects/${projectId}/export`, { headers: { cookie } });
  expect(jsonExport.status).toBe(200);
  const exported = (await jsonExport.json()) as { materials?: { title: string }[] };
  expect(exported.materials?.some((item) => item.title === "brief.txt")).toBe(true);
  const zipExport = await fetch(`${builder.baseUrl}/api/tenants/${tenantId}/projects/${projectId}/export/archive`, { headers: { cookie } });
  expect(zipExport.status).toBe(200);
  expect(zipExport.headers.get("content-type")).toContain("application/zip");
  const zipBytes = new Uint8Array(await zipExport.arrayBuffer());
  expect(zipBytes.byteLength).toBeGreaterThan(22);

  const entries = readZipEntries(zipBytes);
  expect(entries.has("project.json")).toBe(true);
  expect(new TextDecoder().decode(entries.get("planning/materials/brief.txt"))).toBe(MATERIAL_TEXT);
}

async function runSecretsIsolationTest(ctx: SuiteContext): Promise<void> {
  const { builder, cookie, tenantId } = ctx;
  if (!builder) throw new Error("Builder server did not start.");
  const createRes = await postJson(`${builder.baseUrl}/api/tenants/${tenantId}/user-secrets`, cookie, {
    name: "SMOKE_API_KEY", description: "Smoke E2E live-app secret", value: "sk-smoke-secret-value-1234", allowedHost: "api.example.com",
  });
  expect(createRes.status).toBe(201);
  const created = (await createRes.json()) as { id: string; allowedHost: string | null; value?: string };
  expect(created.allowedHost).toBe("api.example.com");
  expect(created.value).toBeUndefined();

  const credUrl = `${builder.baseUrl}/api/tenants/${tenantId}/credentials/${created.id}`;
  expect((await fetch(credUrl, { headers: { cookie } })).status).toBe(404);
  expect((await fetch(credUrl, { method: "PATCH", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ status: "revoked" }) })).status).toBe(404);
  expect((await fetch(credUrl, { method: "DELETE", headers: { cookie } })).status).toBe(404);

  expect((await fetch(`${builder.baseUrl}/api/tenants/${tenantId}/user-secrets/${created.id}`, { method: "DELETE", headers: { cookie } })).status).toBe(204);
  const listRes = await fetch(`${builder.baseUrl}/api/tenants/${tenantId}/user-secrets`, { headers: { cookie } });
  expect(listRes.status).toBe(200);
  expect(((await listRes.json()) as { secrets: { id: string }[] }).secrets.some((item) => item.id === created.id)).toBe(false);
}

describe("Builder E2E smoke suite", () => {
  const ctx: SuiteContext = { cookie: "", tenantId: "", projectId: "", runId: "" };
  beforeAll(async () => {
    ctx.fakeLlm = startFakeLlmServer();
    ctx.builder = await startBuilderServer();
  });
  afterAll(async () => {
    if (ctx.builder && ctx.cookie && ctx.tenantId && ctx.projectId) {
      await fetch(`${ctx.builder.baseUrl}/api/tenants/${ctx.tenantId}/projects/${ctx.projectId}/archive`, {
        method: "POST", headers: { cookie: ctx.cookie },
      }).catch(() => {});
    }
    await stopBuilderServer(ctx.builder);
    if (ctx.fakeLlm) await ctx.fakeLlm.server.stop(true);
  });
  test("1. Single-user boot-token, CSRF & auth boundaries", () => runAuthBoundaryTest(ctx));
  test("2. Provider registration + live SSE project turn", () => runProviderAndSseTurnTest(ctx));
  test("3. Material upload & ZIP export", () => runMaterialAndZipExportTest(ctx));
  test("4. Unified Secrets & isolation", () => runSecretsIsolationTest(ctx));
});
