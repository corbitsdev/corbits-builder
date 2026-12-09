import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { createDB } from "@intx/db";
import {
  createProductApiClient,
  type ProductApiClient,
} from "@corbits-builder/client";
import { createHubRuntime } from "@corbits-builder/hub/app";
import {
  readHubEnvironment,
  readMigrationEnvironment,
} from "@corbits-builder/hub/environment";
import { migrateDatabase } from "@corbits-builder/hub/migrate";
import type { RecordedModelServer } from "./recorded-model.ts";

export type TestHubHandle = Readonly<{
  baseUrl: string;
  workspaceTenantId: string;
  client: ProductApiClient;
  // The signed-up person's session, for a hub call the client has no method for.
  cookie: string;
  // The hub's environment, for a script that writes to its database as the hub would.
  env: Readonly<Record<string, string>>;
  // The concrete type, so a test can file an artifact with @corbits/artifacts' createArtifact.
  db: ReturnType<typeof createDB>["db"];
  // Stops the hub and starts it again on the same port, database and data folder.
  restart: () => Promise<void>;
  close: () => Promise<void>;
}>;

function readTestDbServerConfig(): {
  host: string;
  port: number;
  user: string;
  password: string;
  adminDatabase: string;
} {
  const host = process.env["E2E_DB_HOST"] ?? "127.0.0.1";
  const port = Number(process.env["E2E_DB_PORT"] ?? "5434");
  const user = process.env["E2E_DB_USER"] ?? "corbits_builder_test";
  const password = process.env["E2E_DB_PASSWORD"] ?? "corbits_builder_test";
  const adminDatabase = process.env["E2E_DB_ADMIN_DB"] ?? "postgres";

  if ((port === 5432 || port === 5433) && user === "corbits_builder") {
    throw new Error(
      "Refusing to run E2E tests against the development database.",
    );
  }
  return { host, port, user, password, adminDatabase };
}

/**
 * An empty database for one test hub, created on the e2e Postgres server: its DB_* environment,
 * its connection settings, and a drop that removes it.
 */
export async function createTestDatabase() {
  const server = readTestDbServerConfig();
  const name = `builder_e2e_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const admin = () =>
    postgres({
      host: server.host,
      port: server.port,
      user: server.user,
      password: server.password,
      database: server.adminDatabase,
      max: 1,
      onnotice: () => undefined,
    });
  const createSql = admin();
  try {
    await createSql.unsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await createSql.end();
  }
  return {
    env: {
      DB_HOST: server.host,
      DB_PORT: String(server.port),
      DB_USER: server.user,
      DB_PASSWORD: server.password,
      DB_NAME: name,
      DB_SSL: "false",
    },
    connection: {
      host: server.host,
      port: server.port,
      user: server.user,
      password: server.password,
      database: name,
      ssl: false,
    },
    async drop() {
      const dropSql = admin();
      try {
        await dropSql.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      } finally {
        await dropSql.end();
      }
    },
  };
}

let signUps = 0;

/**
 * A new account's session cookie, signed up through send: global fetch for a served hub, or a hub
 * runtime's app.fetch in process. The auth library limits sign-ups per client address across every
 * hub in one test process, so each sign-up comes from an address of its own.
 */
export async function signUpSessionCookie(
  send: (request: Request) => Response | Promise<Response>,
  baseUrl: string,
  email: string,
  password: string,
  name: string,
): Promise<string> {
  signUps += 1;
  const response = await send(
    new Request(new URL("/api/auth/sign-up/email", baseUrl).href, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-Forwarded-For": `198.18.${String(signUps >> 8)}.${String(signUps & 255)}`,
      },
      body: JSON.stringify({ email, password, name }),
    }),
  );
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`E2E sign-up failed (${response.status}): ${body}`);
  }
  const cookies = response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0])
    .filter((cookie): cookie is string => Boolean(cookie));
  await response.body?.cancel();
  if (cookies.length === 0) {
    throw new Error("E2E sign-up did not return a session cookie");
  }
  return cookies.join("; ");
}

export async function startTestHub(
  recordedModel: Pick<RecordedModelServer, "url">,
  testing?: { toolReplay?: string | undefined },
  // Added to or overriding the hub's environment, such as a bind host or an origin on the hub's port.
  environment: (port: number) => Record<string, string> = () => ({}),
  // Serves the hub some other way, such as in a container, instead of in this process; returns its stop.
  serve?: (env: Record<string, string>) => Promise<() => Promise<void>>,
): Promise<TestHubHandle> {
  const database = await createTestDatabase();
  const handle = createDB(database.connection);

  const dataDir = await mkdtemp(join(tmpdir(), "builder-e2e-hub-"));
  const fakeCredentialSecret = `sk-fake-e2e-secret-${crypto.randomUUID()}`;

  // Auth and sidecar origin configuration require the hub's loopback port before createHubRuntime boots.
  const probeServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response("probe"),
  });
  const port = probeServer.port;
  await probeServer.stop(true);
  if (port === undefined) {
    throw new Error("Failed to allocate ephemeral port for E2E hub");
  }

  const baseUrl = `http://127.0.0.1:${port}`;
  const hubEnv: Record<string, string> = {
    ...(process.env["PATH"] ? { PATH: process.env["PATH"] } : {}),
    HOME: process.env["HOME"] ?? tmpdir(),
    USER: process.env["USER"] ?? "e2e",
    TMPDIR: process.env["TMPDIR"] ?? tmpdir(),
    ...database.env,
    HOST: "127.0.0.1",
    PORT: String(port),
    BETTER_AUTH_BASE_URL: baseUrl,
    HUB_PUBLIC_URL: baseUrl,
    HUB_API_ORIGIN: baseUrl,
    UI_PUBLIC_URL: baseUrl,
    HUB_DATA_DIR: dataDir,
    CREDENTIAL_ENCRYPTION_KEY:
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    PRINCIPAL_KEY_ENCRYPTION_KEY:
      "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
    BETTER_AUTH_SECRET:
      "e2e-better-auth-secret-at-least-32-characters-long-123456",
    GOOGLE_EMULATE_URL: "http://127.0.0.1:9999",
    COORDINATOR_START_TIMEOUT_MS: "120000",
    ...environment(port),
  };

  let runtime: Awaited<ReturnType<typeof createHubRuntime>> | undefined;
  let server: ReturnType<typeof Bun.serve> | undefined;
  let stopServed: (() => Promise<void>) | undefined;

  const boot = async () => {
    if (serve) {
      stopServed = await serve(hubEnv);
      return;
    }
    runtime = await createHubRuntime(readHubEnvironment(hubEnv), testing);
    server = Bun.serve({
      hostname: runtime.hostname,
      port: runtime.port,
      fetch: runtime.app.fetch,
      websocket: runtime.websocket,
    });
    runtime.start();
  };
  const halt = async () => {
    if (stopServed) await stopServed();
    stopServed = undefined;
    if (server) await server.stop(true);
    if (runtime) await runtime.close();
    server = undefined;
    runtime = undefined;
  };

  try {
    await migrateDatabase(readMigrationEnvironment(hubEnv));
    await boot();

    const cookie = await signUpSessionCookie(
      fetch,
      baseUrl,
      "e2e@corbits.dev",
      "e2e-password-123456",
      "E2E Builder",
    );

    const client = createProductApiClient({
      baseUrl,
      headers: {
        Cookie: cookie,
        Origin: baseUrl,
      },
    });

    const workspace = await client.createWorkspace({
      name: "E2E Replay Workspace",
    });
    const workspaceTenantId = workspace.id;

    const customProvider = await client.createCustomProvider(
      workspaceTenantId,
      {
        name: "Recorded Replay",
        models: [
          {
            id: "recorded-replay",
            label: "Recorded Replay",
            contextWindow: 400_000,
            maxOutputTokens: 128_000,
          },
        ],
        connection: {
          api: "openai-compatible",
          baseURL: `${recordedModel.url}/v1`,
          secret: fakeCredentialSecret,
        },
      },
    );

    const binding = {
      provider: customProvider.id,
      model: "recorded-replay",
      effort: "high" as const,
    };

    await client.savePersonalSettings(workspaceTenantId, {
      command: "save_settings",
      idempotencyKey: crypto.randomUUID(),
      fields: {
        models: {
          baseVersion: 0,
          value: {
            profile: "recorded_replay",
            custom: [
              {
                id: "recorded_replay",
                label: "Recorded Replay",
                tiers: {
                  low: binding,
                  medium: binding,
                  high: binding,
                  max: binding,
                },
              },
            ],
          },
        },
      },
    });

    return {
      baseUrl,
      workspaceTenantId,
      client,
      cookie,
      env: hubEnv,
      db: handle.db,
      restart: async () => {
        await halt();
        await boot();
      },
      close: async () => {
        await halt();
        await handle.close();
        await rm(dataDir, { recursive: true, force: true });
        await database.drop();
      },
    };
  } catch (error) {
    await halt();
    await handle.close();
    await rm(dataDir, { recursive: true, force: true });
    await database.drop();
    throw error;
  }
}
