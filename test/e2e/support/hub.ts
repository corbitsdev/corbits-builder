import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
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
import type { HubServices } from "@corbits-builder/hub/services";
import { createTestDatabase, openTestDb } from "./database.ts";
import type { RecordedModelServer } from "./recorded-model.ts";

export type HubRuntime = Awaited<ReturnType<typeof createHubRuntime>>;
/** What a test may set of how the hub runs its tools. */
export type HubTesting = Parameters<typeof createHubRuntime>[1];
/** The running hub's features: artifacts, checks, plans, values and the worker's tool ports. */
export type HubFeatures = HubRuntime["features"];

/** A connection to a test hub's database for SQL a test runs itself; it outlives a restart. */
export type TestDb = ReturnType<typeof openTestDb>;

export type TestHubHandle = Readonly<{
  baseUrl: string;
  workspaceTenantId: string;
  client: ProductApiClient;
  // The signed-up person's session, for a hub call the client has no method for.
  cookie: string;
  // The signed-up person's user id.
  userId: string;
  // The hub's environment, for a script that writes to its database as the hub would.
  env: Readonly<Record<string, string>>;
  db: TestDb;
  // The running hub's services: its RunControl, access and database. A restart replaces them.
  services: () => HubServices;
  // The running hub's own features, the ones its routes and its worker's tools call.
  features: () => HubFeatures;
  // Stops the hub and starts it again on the same port, database and data folder.
  restart: () => Promise<void>;
  close: () => Promise<void>;
}>;

const SignedUp = type({ user: { id: "string" } });

let signUps = 0;

/**
 * A new account's session cookie and user id, signed up through send: global fetch for a served
 * hub, or a hub runtime's app.fetch in process. The auth library limits sign-ups per client address
 * across every hub in one test process, so each sign-up comes from an address of its own.
 */
export async function signUpPerson(
  send: (request: Request) => Response | Promise<Response>,
  baseUrl: string,
  email: string,
  password: string,
  name: string,
): Promise<{ cookie: string; userId: string }> {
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
  const { user } = SignedUp.assert(await response.json());
  if (cookies.length === 0) {
    throw new Error("E2E sign-up did not return a session cookie");
  }
  return { cookie: cookies.join("; "), userId: user.id };
}

/**
 * The real hub on a database and data folder of its own: migrated, its runtime created (neither
 * served nor started), and a person signed up through it. `environment` is the hub's environment
 * but for the database and the data folder; its BETTER_AUTH_BASE_URL is the origin the person calls
 * from. `restart` closes the runtime and creates another on the same database and folder; `close`
 * closes it and always drops the database and removes the folder, even when the runtime's close
 * fails.
 */
export async function bootHub(
  environment: Readonly<Record<string, string>>,
  testing?: HubTesting,
) {
  const database = await createTestDatabase("e2e");
  const dataDir = await mkdtemp(join(tmpdir(), "builder-e2e-hub-"));
  const env: Readonly<Record<string, string>> = {
    ...environment,
    ...database.env,
    HUB_DATA_DIR: dataDir,
  };
  const db = openTestDb(database.connection);
  let runtime: HubRuntime | undefined;
  const current = () => {
    if (!runtime) throw new Error("The test hub is closed");
    return runtime;
  };
  const halt = async () => {
    const closing = runtime;
    runtime = undefined;
    await closing?.close();
  };
  const close = async () => {
    try {
      await halt();
    } finally {
      try {
        await db.close();
      } finally {
        await rm(dataDir, { recursive: true, force: true });
        await database.drop();
      }
    }
  };
  try {
    await migrateDatabase(readMigrationEnvironment(env));
    const opened = await createHubRuntime(readHubEnvironment(env), testing);
    runtime = opened;
    const origin = env["BETTER_AUTH_BASE_URL"];
    if (origin === undefined)
      throw new Error("A test hub's environment names BETTER_AUTH_BASE_URL");
    const person = await signUpPerson(
      (request) => opened.app.fetch(request),
      origin,
      `e2e-${randomUUID()}@example.invalid`,
      randomBytes(16).toString("hex"),
      "E2E person",
    );
    return {
      env,
      dataDir,
      db,
      origin,
      person,
      current,
      restart: async () => {
        await halt();
        runtime = await createHubRuntime(readHubEnvironment(env), testing);
        return runtime;
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/** The hub served on a port of its own with its embedded worker started, on the recorded model. */
export async function startTestHub(
  recordedModel: Pick<RecordedModelServer, "url">,
  testing?: HubTesting,
): Promise<TestHubHandle> {
  // better-auth checks each request's Origin against the base URL, which names the hub's port.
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
  const hub = await bootHub(
    {
      ...(process.env["PATH"] ? { PATH: process.env["PATH"] } : {}),
      HOME: process.env["HOME"] ?? tmpdir(),
      USER: process.env["USER"] ?? "e2e",
      TMPDIR: process.env["TMPDIR"] ?? tmpdir(),
      HOST: "127.0.0.1",
      PORT: String(port),
      BETTER_AUTH_BASE_URL: baseUrl,
      HUB_PUBLIC_URL: baseUrl,
      UI_PUBLIC_URL: baseUrl,
      SERVER_PROVIDER_KEYS: "false",
      CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      GOOGLE_EMULATE_URL: "http://127.0.0.1:9999",
    },
    testing,
  );

  let server: ReturnType<typeof Bun.serve> | undefined;
  const serve = async (runtime: HubRuntime) => {
    server = Bun.serve({
      hostname: runtime.hostname,
      port: runtime.port,
      fetch: runtime.app.fetch,
      // A run's stream stays open, silent, while its model is held.
      idleTimeout: 0,
    });
    await runtime.start();
  };
  const unserve = async () => {
    const serving = server;
    server = undefined;
    await serving?.stop(true);
  };
  const close = async () => {
    try {
      await unserve();
    } finally {
      await hub.close();
    }
  };

  try {
    await serve(hub.current());
    const { cookie, userId } = hub.person;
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
          secret: `sk-fake-e2e-secret-${randomUUID()}`,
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
      idempotencyKey: randomUUID(),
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
      userId,
      env: hub.env,
      db: hub.db,
      services: () => hub.current().services,
      features: () => hub.current().features,
      restart: async () => {
        await unserve();
        await serve(await hub.restart());
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
