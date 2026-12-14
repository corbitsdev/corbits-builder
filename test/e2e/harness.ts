import { expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { SQL } from "bun";
import { readEnv } from "../../apps/server/src/db/environment.ts";

const REPO_ROOT = resolve(import.meta.dir, "..", "..");
const DEFAULT_DB_URL = "postgres://builder:builder@127.0.0.1:5435/builder";
export const FAKE_MODEL_ID = "smoke-model";
export const FAKE_DELTAS = ["Hello ", "from smoke E2E!"] as const;
export const EXPECTED_REPLY = FAKE_DELTAS.join("");

export type EphemeralDb = { name: string; url: string; adminUrl: string };
export type ServerHandle = {
  proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  baseUrl: string;
  bootToken: string;
  dataDir: string;
  db: EphemeralDb;
};
export type FakeLlmHandle = {
  server: ReturnType<typeof Bun.serve>;
  baseUrl: string;
  requests: () => number;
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
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.close();
  }
  return { name, url: dbUrl.toString(), adminUrl: adminUrl.toString() };
}

async function dropEphemeralDb(db: EphemeralDb): Promise<void> {
  const admin = new SQL(db.adminUrl);
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS "${db.name}" WITH (FORCE)`);
  } finally {
    await admin.close();
  }
}

function buildSseCompletionBody(): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const created = Math.floor(Date.now() / 1000);
  const id = `chatcmpl-smoke-${crypto.randomUUID().slice(0, 8)}`;
  const chunks = [
    ...FAKE_DELTAS.map((content, index) => ({
      id,
      object: "chat.completion.chunk",
      created,
      model: FAKE_MODEL_ID,
      choices: [{ index: 0, delta: index === 0 ? { role: "assistant", content } : { content }, finish_reason: null }],
    })),
    {
      id,
      object: "chat.completion.chunk",
      created,
      model: FAKE_MODEL_ID,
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

export function startFakeLlmServer(): FakeLlmHandle {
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

function childEnv(
  port: number,
  filesPort: number,
  dataDir: string,
  databaseUrl: string,
  singleUser: boolean,
): Record<string, string> {
  const env: Record<string, string> = {
    PATH: readEnv("PATH") ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: readEnv("HOME") ?? tmpdir(),
    TMPDIR: readEnv("TMPDIR") ?? tmpdir(),
    HOST: "127.0.0.1",
    PORT: String(port),
    FILES_PORT: String(filesPort),
    SERVER_PUBLIC_URL: `http://127.0.0.1:${String(port)}`,
    BUILDER_DATA: dataDir,
    DATABASE_URL: databaseUrl,
  };
  if (singleUser) {
    env.BUILDER_SINGLE_USER = "1";
  } else {
    env.BETTER_AUTH_SECRET = "e2e-multi-user-test-secret-at-least-32-chars";
  }
  return env;
}

async function readBootToken(
  stdout: ReadableStream<Uint8Array>,
  stderrRef: () => string,
  singleUser: boolean,
): Promise<string> {
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + 10_000;
  try {
    while (Date.now() < deadline) {
      const next = await Promise.race([reader.read(), timeoutAfter(Math.max(50, deadline - Date.now()))]);
      if (next === "timeout" || next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
      if (singleUser) {
        const match = /\?local_token=([0-9a-f]+)/i.exec(buffer);
        if (match?.[1] !== undefined) return match[1];
      } else if (buffer.includes("Builder server is at http://")) {
        return "";
      }
    }
    const label = singleUser ? "local_token" : "Builder server ready line";
    throw new Error(`Timed out waiting for ${label}. stdout=${buffer} stderr=${stderrRef()}`);
  } finally {
    reader.releaseLock();
  }
}

export async function startBuilderServer(options: { singleUser?: boolean } = {}): Promise<ServerHandle> {
  const singleUser = options.singleUser ?? true;
  const [port, filesPort, dataDir, db] = await Promise.all([
    reservePort(),
    reservePort(),
    mkdtemp(join(tmpdir(), "builder-e2e-")),
    createEphemeralDb(),
  ]);
  const proc = Bun.spawn(["bun", "run", "apps/server/src/main.ts"], {
    cwd: REPO_ROOT,
    env: childEnv(port, filesPort, dataDir, db.url, singleUser),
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
    const bootToken = await readBootToken(proc.stdout, () => stderrText, singleUser);
    return { proc, baseUrl: `http://127.0.0.1:${String(port)}`, bootToken, dataDir, db };
  } catch (cause) {
    proc.kill("SIGKILL");
    await rm(dataDir, { recursive: true, force: true });
    await dropEphemeralDb(db);
    throw cause;
  }
}

export async function stopBuilderServer(handle: ServerHandle | undefined): Promise<void> {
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

export function postJson(url: string, cookie: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

export async function exchangeBootToken(builder: ServerHandle): Promise<string> {
  const exchange = await fetch(`${builder.baseUrl}/api/auth/get-session?local_token=${builder.bootToken}`);
  expect(exchange.status).toBe(200);
  const setCookie = exchange.headers.get("set-cookie") ?? "";
  expect(setCookie).toContain("builder_local_session=");
  expect(setCookie.toLowerCase()).toContain("httponly");
  return setCookie.split(";")[0] ?? "";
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

export async function waitForRunIdle(baseUrl: string, cookie: string, tenantId: string, runId: string): Promise<void> {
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

export async function collectDeltaText(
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

export function readZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65_557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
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
