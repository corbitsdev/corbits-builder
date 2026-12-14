import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import { createHubRuntime } from "@corbits-builder/hub/app";
import {
  readHubEnvironment,
  readMigrationEnvironment,
} from "@corbits-builder/hub/environment";
import { migrateDatabase } from "@corbits-builder/hub/migrate";
import type { CustomModel, ModelChoice } from "@corbits-builder/schemas/models";
import {
  ProductApiError,
  createProductApiClient,
} from "@corbits-builder/client";
import { createTestDatabase, openTestDb } from "./support/database.ts";
import { signUpPerson } from "./support/hub.ts";

const CatalogRows = type({
  credentials: "number",
  connections: "number",
  kept: "number",
});

// A fake endpoint that answers the OpenAI and Anthropic model lists and records each key it is sent.
function fakeEndpoint() {
  const seen: (string | null)[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      seen.push(
        request.headers.get("authorization") ??
          request.headers.get("x-api-key"),
      );
      return new URL(request.url).pathname === "/v1/models"
        ? Response.json({ data: [{ id: "local-model" }] })
        : new Response(null, { status: 404 });
    },
  });
  return { seen, server, origin: `http://127.0.0.1:${server.port}` };
}

// A person adds their own endpoints, each on the API it speaks, and binds a profile to their
// models; a project's runs then call those endpoints. A key stays on its origin, edits reach only
// the workspace that owns the provider, and removing it leaves nothing in the catalog. The
// endpoints are local fakes; the keys are fake.
test("custom providers bind runs to their API, keep each key on its origin, and remove cleanly", async () => {
  const database = await createTestDatabase("e2e");
  const db = openTestDb(database.connection);
  const directory = await mkdtemp(
    join(tmpdir(), "builder-e2e-custom-provider-"),
  );
  const fake = () => `fake-custom-${randomBytes(8).toString("hex")}`;
  const [key, second, replacement] = [fake(), fake(), fake()];
  const home = fakeEndpoint();
  const elsewhere = fakeEndpoint();
  const origin = "http://127.0.0.1:1";
  const environment: Record<string, string> = {
    ...database.env,
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    // Never bound: requests go straight to the app.
    PORT: "1",
    BETTER_AUTH_BASE_URL: origin,
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    SERVER_PROVIDER_KEYS: "false",
    HUB_DATA_DIR: join(directory, "hub"),
  };
  let runtime: Awaited<ReturnType<typeof createHubRuntime>> | undefined;
  try {
    await migrateDatabase(readMigrationEnvironment(environment));
    runtime = await createHubRuntime(readHubEnvironment(environment));
    const { app, services } = runtime;
    const responses: string[] = [];
    const { cookie, userId } = await signUpPerson(
      (request) => app.fetch(request),
      origin,
      `custom-${randomUUID()}@example.invalid`,
      randomBytes(16).toString("hex"),
      "Custom e2e",
    );
    const workspace = async (name: string) =>
      (await client.createWorkspace({ name })).id;
    const client = createProductApiClient({
      baseUrl: origin,
      headers: { cookie, origin },
      fetch: async (request) => {
        const response = await app.fetch(request);
        responses.push(await response.clone().text());
        return response;
      },
    });
    const tenantId = await workspace("Custom");
    const refusal = async (work: Promise<unknown>) => {
      try {
        await work;
      } catch (error) {
        if (!(error instanceof ProductApiError)) throw error;
        return {
          status: error.response.status,
          ...((await error.response.clone().json()) as object),
        };
      }
      throw new Error("expected a refusal");
    };
    const catalogRows = async () => {
      const [row] = CatalogRows.array().assert(
        await db.execute(sql`select
          (select count(*)::int from credential where name like 'custom-provider %') as credentials,
          (select count(*)::int from model_provider where name like 'custom-provider %') as connections,
          (select count(*)::int from custom_model_provider) as kept`),
      );
      return { ...row };
    };

    const local = {
      id: "local-model",
      label: "Local Model",
      contextWindow: 131072,
      maxOutputTokens: 16384,
    } satisfies CustomModel;
    const keyed = await client.createCustomProvider(tenantId, {
      name: "Local",
      models: [local],
      connection: {
        api: "openai-compatible",
        baseURL: `${home.origin}/v1`,
        secret: key,
      },
    });
    const messages = await client.createCustomProvider(tenantId, {
      name: "Messages",
      models: [local],
      connection: { api: "anthropic", baseURL: home.origin, secret: second },
    });
    expect(await catalogRows()).toEqual({
      credentials: 2,
      connections: 2,
      kept: 2,
    });

    // Reading settings sends nothing to a custom endpoint; the availability route probes on demand.
    const catalog = await client.modelCatalog(tenantId);
    expect(home.seen).toEqual([]);
    const listed = catalog.providers.find((entry) => entry.id === keyed.id)!;
    expect(listed).toMatchObject({
      kind: "custom",
      plugin: "openai-compatible",
      label: "Local",
      models: [local],
    });
    expect(listed.connections).toEqual([
      {
        id: expect.any(String),
        name: "Local",
        credentialSet: true,
        keyless: false,
      },
    ]);
    const connection = listed.connections[0]!.id;
    const availability = await app.fetch(
      new Request(
        `${origin}/api/tenants/${tenantId}/availability/models/${connection}`,
        { headers: { origin, cookie } },
      ),
    );
    expect(await availability.json()).toMatchObject({ state: "connected" });
    expect(home.seen).toEqual([`Bearer ${key}`]);
    expect(catalog.unresolved?.code).toBe("model_profile_custom");

    const tiers = {
      low: { provider: messages.id, model: local.id, effort: "low" },
      medium: { provider: keyed.id, model: local.id, effort: "medium" },
      high: { provider: keyed.id, model: local.id, effort: "high" },
      max: { provider: keyed.id, model: local.id, effort: "max" },
    } as const;
    const choice: ModelChoice = {
      profile: "mine",
      custom: [{ id: "mine", label: "Mine", tiers }],
    };
    const mine = await client.personalSettings(tenantId);
    const saved = await client.savePersonalSettings(tenantId, {
      command: "save_settings",
      idempotencyKey: randomUUID(),
      fields: {
        models: {
          value: choice,
          baseVersion: mine.fields.models?.version ?? 0,
        },
      },
    });
    expect(saved.savedFields).toEqual(["models"]);

    // Import hands its profile to project creation, which refuses one it does not know.
    expect(
      await refusal(
        client.importProject(tenantId, {
          file: {
            format: "corbits-builder.project",
            version: 1,
            title: "Imported",
            documents: [],
          },
          profile: "unknown_profile",
        }),
      ),
    ).toMatchObject({ status: 400, code: "model_profile_unknown" });

    // A project on the profile calls each role's tier on the endpoint and with the key of the
    // provider the tier names.
    const projectId = `p-${randomUUID().replaceAll("-", "")}`;
    await client.mutateProject(tenantId, projectId, {
      mutationId: `mut-create-${projectId}`,
      idempotencyKey: `idem-create-${projectId}`,
      command: "create_project",
      payload: { title: "Custom", profile: "mine" },
    });
    const bound = async (role: "coder" | "reviewer") => {
      const binding = await services.models.bind(
        projectId,
        userId,
        `role/${role}`,
      );
      return {
        model: binding.model,
        kind: binding.kind,
        baseUrl: binding.baseUrl,
        credential: binding.credential,
      };
    };
    expect(await bound("coder")).toEqual({
      model: local.id,
      kind: "openai-compatible",
      baseUrl: `${home.origin}/v1`,
      credential: { type: "api-key", value: key },
    });
    expect(await bound("reviewer")).toEqual({
      model: local.id,
      kind: "anthropic",
      baseUrl: home.origin,
      credential: { type: "api-key", value: second },
    });

    // An edit without a connection renames and replaces models on the same connection.
    const renamed = { ...local, id: "renamed-model", label: "Renamed" };
    await client.updateCustomProvider(tenantId, keyed.id, {
      name: "Local renamed",
      models: [renamed],
    });
    const edited = (await client.modelCatalog(tenantId)).providers.find(
      (entry) => entry.id === keyed.id,
    )!;
    expect(edited).toMatchObject({ label: "Local renamed", models: [renamed] });
    expect(edited.connections[0]!.id).toBe(connection);

    // A new origin takes its own key; the provider keeps its id, the old key is gone, and neither
    // origin is sent the other's key.
    await client.updateCustomProvider(tenantId, keyed.id, {
      name: "Local renamed",
      models: [renamed],
      connection: {
        api: "openai-compatible",
        baseURL: `${elsewhere.origin}/v1`,
        secret: replacement,
      },
    });
    const moved = (await client.modelCatalog(tenantId)).providers.find(
      (entry) => entry.id === keyed.id,
    )!;
    expect(moved.baseURL).toBe(`${elsewhere.origin}/v1`);
    const movedConnection = moved.connections[0]!.id;
    await app.fetch(
      new Request(
        `${origin}/api/tenants/${tenantId}/availability/models/${movedConnection}`,
        { headers: { origin, cookie } },
      ),
    );
    expect(elsewhere.seen).toEqual([`Bearer ${replacement}`]);
    expect(home.seen).not.toContain(`Bearer ${replacement}`);
    expect(await catalogRows()).toEqual({
      credentials: 2,
      connections: 2,
      kept: 2,
    });

    // Another workspace of the same person cannot edit or remove it.
    const other = await workspace("Other");
    expect(
      await refusal(
        client.updateCustomProvider(other, keyed.id, {
          name: "Taken",
          models: [local],
        }),
      ),
    ).toMatchObject({ status: 404, code: "custom_provider_not_found" });
    expect(
      await refusal(client.removeCustomProvider(other, keyed.id)),
    ).toMatchObject({ status: 404, code: "custom_provider_not_found" });

    // A server that needs no key is tested with none, and connects keyless.
    const asked = home.seen.length;
    expect(
      await client.testProvider(tenantId, {
        plugin: "openai-compatible",
        baseURL: `${home.origin}/v1`,
        keyless: true,
      }),
    ).toEqual({ status: "connected" });
    expect(home.seen.slice(asked)).toEqual([null]);
    const unnamed = {
      id: local.id,
      contextWindow: 8192,
      maxOutputTokens: 1024,
    };
    const keyless = await client.createCustomProvider(tenantId, {
      name: "Keyless",
      models: [unnamed],
      connection: {
        api: "openai-compatible",
        baseURL: `${home.origin}/v1`,
        keyless: true,
      },
    });
    expect(
      (await client.modelCatalog(tenantId)).providers.find(
        (entry) => entry.id === keyless.id,
      ),
    ).toMatchObject({
      models: [unnamed],
      connections: [
        {
          id: expect.any(String),
          name: "Keyless",
          credentialSet: false,
          keyless: true,
        },
      ],
    });

    // Removing a provider a profile binds is allowed; the profile then stops being runnable.
    await client.removeCustomProvider(tenantId, keyed.id);
    await client.removeCustomProvider(tenantId, messages.id);
    await client.removeCustomProvider(tenantId, keyless.id);
    expect(await catalogRows()).toEqual({
      credentials: 0,
      connections: 0,
      kept: 0,
    });
    for (const body of responses)
      for (const secret of [key, second, replacement])
        expect(body.includes(secret)).toBe(false);
  } finally {
    await runtime?.close();
    await home.server.stop(true);
    await elsewhere.server.stop(true);
    await db.close();
    await database.drop();
    await rm(directory, { recursive: true, force: true });
  }
}, 180_000);
