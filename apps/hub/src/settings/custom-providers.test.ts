import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { tenantChainIds } from "../access/index.ts";
import { enabledConnections } from "../credentials/model-providers.ts";
import { ORIGIN_KEY } from "../credentials/providers.ts";
import { credential, modelProvider, settingsRecord } from "../db/schema.ts";
import { newId } from "../lib/id.ts";
import { connectedProviders } from "../projects/model-choice.ts";
import {
  createCustomProvider,
  modelDirectory,
  removeCustomProvider,
  updateCustomProvider,
} from "./custom-providers.ts";
import { createModelBinding } from "../inference/model-binding.ts";
import { defaultSettings } from "./policy.ts";
import { openTestHub, type TestHub } from "./test-database.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

const models = [
  { id: "local-1", contextWindow: 32_000, maxOutputTokens: 4_000 },
];

describe.skipIf(PG_TEST_URL === undefined)("on Postgres", () => {
  let hub: TestHub;

  beforeAll(async () => {
    hub = await openTestHub(PG_TEST_URL ?? "", "settings");
  });
  afterAll(async () => {
    await hub?.close();
  });

  const seenFrom = async (tenantId: string) => {
    const connections = await enabledConnections(
      hub.db,
      await tenantChainIds(hub.db, tenantId),
    );
    return {
      connections,
      directory: await modelDirectory(hub.db, connections),
    };
  };

  const connectionOf = async (customId: string) => {
    const { directory } = await seenFrom(hub.projectTenantId);
    const entry = directory.find((each) => each.id === customId);
    if (entry?.kind !== "custom") throw new Error("no custom provider");
    const [row] = await hub.db
      .select()
      .from(modelProvider)
      .where(eq(modelProvider.id, entry.connection));
    return { entry, row: row! };
  };

  test("a custom provider is kept with its connection and key, which the tenants below it see", async () => {
    const { id } = await createCustomProvider(
      hub.db,
      hub.cipher,
      hub.workspaceId,
      {
        name: "My server",
        models,
        connection: {
          api: "openai-compatible",
          baseURL: "https://llm.example/v1",
          secret: "server-key",
        },
      },
    );
    const { entry, row } = await connectionOf(id);
    expect(entry).toMatchObject({
      label: "My server",
      plugin: "openai-compatible",
      baseURL: "https://llm.example/v1",
      keyless: false,
      models,
    });
    expect(row.tenantId).toBe(hub.workspaceId);
    expect(await hub.vault.material(row.credentialId!)).toEqual({
      kind: "api-key",
      value: "server-key",
    });

    // A new endpoint takes a new key, and the old one goes.
    await updateCustomProvider(hub.db, hub.cipher, hub.workspaceId, id, {
      name: "Renamed",
      models,
      connection: {
        api: "anthropic",
        baseURL: "http://127.0.0.1:9",
        keyless: true,
      },
    });
    const updated = await connectionOf(id);
    expect(updated.entry).toMatchObject({ label: "Renamed", keyless: true });
    expect(updated.row).toMatchObject({
      kind: "anthropic",
      credentialId: null,
    });
    expect(await hub.vault.get(row.credentialId!)).toBeUndefined();

    // Only the tenant that made it may change or remove it.
    await expect(
      removeCustomProvider(hub.db, hub.cipher, hub.projectTenantId, id),
    ).rejects.toMatchObject({ code: "custom_provider_not_found" });
    await removeCustomProvider(hub.db, hub.cipher, hub.workspaceId, id);
    expect(
      (await seenFrom(hub.projectTenantId)).directory.some(
        (each) => each.id === id,
      ),
    ).toBe(false);
  });

  test("a server that takes no key counts as connected", async () => {
    const { id } = await createCustomProvider(
      hub.db,
      hub.cipher,
      hub.workspaceId,
      {
        name: "Local",
        models,
        connection: {
          api: "openai-compatible",
          baseURL: "http://127.0.0.1:11434/v1",
          keyless: true,
        },
      },
    );
    const { connections, directory } = await seenFrom(hub.projectTenantId);
    expect(connectedProviders(directory, connections, () => true)).toContain(
      id,
    );
    await removeCustomProvider(hub.db, hub.cipher, hub.workspaceId, id);
  });

  test("a project's call binds the coordinator to the connected provider with its key", async () => {
    const key = await hub.vault.put({
      tenantId: hub.installId,
      name: "anthropic key",
      material: { kind: "api-key", value: "anthropic-secret" },
      metadata: { [ORIGIN_KEY]: "https://api.anthropic.com" },
    });
    await hub.db.insert(modelProvider).values({
      id: newId("mpr"),
      tenantId: hub.installId,
      name: "anthropic",
      kind: "anthropic",
      baseUrl: "https://api.anthropic.com",
      credentialId: key.id,
    });
    const models = createModelBinding({ db: hub.db, vault: hub.vault });
    const binding = await models.bind(
      hub.projectId,
      hub.personId,
      "coordinator",
    );
    expect(binding).toMatchObject({
      kind: "anthropic",
      baseUrl: "https://api.anthropic.com",
      credential: { type: "api-key", value: "anthropic-secret" },
      retry: { backoffMs: [2_000, 8_000, 30_000] },
    });
    expect(binding.limits.maxOutputTokens).toBeGreaterThan(0);

    // A workspace whose provider policy leaves the connection out has no provider to call.
    const policy = (names: string[]) => ({
      ...defaultSettings(),
      providerNames: { value: names, version: 1 },
    });
    await hub.db.insert(settingsRecord).values({
      tenantId: hub.workspaceId,
      scopeKey: "tenant",
      fields: policy(["another"]),
    });
    await expect(
      models.bind(hub.projectId, hub.personId, "coordinator"),
    ).rejects.toMatchObject({ code: "model_provider_missing" });
    await hub.db
      .update(settingsRecord)
      .set({ fields: policy(["anthropic"]) })
      .where(eq(settingsRecord.tenantId, hub.workspaceId));
    expect(
      await models.bind(hub.projectId, hub.personId, "coordinator"),
    ).toMatchObject({ kind: "anthropic" });
    await hub.db
      .delete(settingsRecord)
      .where(eq(settingsRecord.tenantId, hub.workspaceId));

    // A revoked key leaves the provider unconnected rather than sending nothing.
    await hub.db
      .update(credential)
      .set({ status: "revoked" })
      .where(eq(credential.id, key.id));
    await expect(
      models.bind(hub.projectId, hub.personId, "coordinator"),
    ).rejects.toMatchObject({ code: "model_provider_missing" });
  });
});
