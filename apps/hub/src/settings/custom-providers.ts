/**
 * A person's own model endpoint: its name and models, beside the model connection it runs on and
 * that connection's key. The three are written in one transaction, so a failed step leaves none.
 */
import { and, eq, inArray } from "drizzle-orm";
import { type } from "arktype";
import {
  createVault,
  type CredentialCipher,
} from "@corbits-builder/credential-vault";
import { getLogger } from "@corbits-builder/log";
import {
  CustomApi,
  CustomModel,
  type CustomProviderCreate,
  type CustomProviderUpdate,
} from "@corbits-builder/schemas/models";
import {
  CUSTOM_APIS,
  MODEL_PROVIDERS,
  type ModelDirectory,
} from "../config/models.ts";
import type { Database, DatabaseExecutor } from "../db/index.ts";
import { customModelProvider, modelProvider } from "../db/schema.ts";
import { newId } from "../lib/id.ts";
import { RequestError } from "../http/errors.ts";
import {
  credentialInUse,
  type ModelConnection,
} from "../credentials/model-providers.ts";
import { ORIGIN_KEY } from "../credentials/providers.ts";

const log = getLogger(["corbits-builder", "hub", "custom-providers"]);
const storedModels = CustomModel.array();

/**
 * The shipped providers and each custom provider whose connection is among `rows`, with its
 * models: given a tenant's enabled connections, the providers it can choose from.
 */
export async function modelDirectory(
  db: DatabaseExecutor,
  rows: readonly ModelConnection[],
): Promise<ModelDirectory> {
  if (rows.length === 0) return MODEL_PROVIDERS;
  const saved = await db
    .select()
    .from(customModelProvider)
    .where(
      inArray(
        customModelProvider.modelProviderId,
        rows.map((row) => row.id),
      ),
    );
  return [
    ...MODEL_PROVIDERS,
    ...saved.flatMap((entry) => {
      const row = rows.find(({ id }) => id === entry.modelProviderId);
      if (!row) return [];
      const models = storedModels(entry.models);
      if (models instanceof type.errors) {
        log.warn("Skipping custom provider {id}: stored models are invalid", {
          id: entry.id,
          errors: models.summary,
        });
        return [];
      }
      return [
        {
          id: entry.id,
          plugin: row.plugin,
          kind: "custom" as const,
          connection: row.id,
          keyless: entry.keyless,
          label: entry.name,
          hint: CUSTOM_APIS[CustomApi.assert(row.plugin)],
          baseURL: row.baseURL,
          models,
        },
      ];
    }),
  ];
}

// The key a connection runs on, or none for a server that takes no key. A key reaches only its
// endpoint's origin, which its metadata names for the person reading the credential list.
async function keyFor(
  tx: DatabaseExecutor,
  cipher: CredentialCipher,
  tenantId: string,
  connection: CustomProviderCreate["connection"],
): Promise<string | null> {
  if (!("secret" in connection)) return null;
  const stored = await createVault({ db: tx, cipher }).put({
    tenantId,
    name: `custom-provider ${crypto.randomUUID()}`,
    material: { kind: "api-key", value: connection.secret },
    metadata: {
      [ORIGIN_KEY]: new URL(connection.baseURL).origin,
    },
  });
  return stored.id;
}

async function dropKey(
  tx: DatabaseExecutor,
  cipher: CredentialCipher,
  id: string | null,
) {
  if (id === null || (await credentialInUse(tx, id))) return;
  await createVault({ db: tx, cipher }).remove(id);
}

/** A custom provider this tenant owns, with its connection; a parent's is not found. */
async function owned(db: DatabaseExecutor, tenantId: string, id: string) {
  const [row] = await db
    .select({
      modelProviderId: modelProvider.id,
      credentialId: modelProvider.credentialId,
    })
    .from(customModelProvider)
    .innerJoin(
      modelProvider,
      eq(modelProvider.id, customModelProvider.modelProviderId),
    )
    .where(
      and(eq(customModelProvider.id, id), eq(modelProvider.tenantId, tenantId)),
    );
  if (!row) throw new RequestError(404, "custom_provider_not_found");
  return row;
}

/** Makes the connection and its key, and keeps the name and models beside them. */
export async function createCustomProvider(
  db: Database["db"],
  cipher: CredentialCipher,
  tenantId: string,
  input: CustomProviderCreate,
): Promise<{ id: string }> {
  const id = newId("cmp");
  await db.transaction(async (tx) => {
    const credentialId = await keyFor(tx, cipher, tenantId, input.connection);
    const modelProviderId = newId("mpr");
    await tx.insert(modelProvider).values({
      id: modelProviderId,
      tenantId,
      name: `custom-provider ${crypto.randomUUID()}`,
      kind: input.connection.api,
      baseUrl: input.connection.baseURL,
      credentialId,
    });
    await tx.insert(customModelProvider).values({
      id,
      modelProviderId,
      name: input.name,
      models: input.models,
      keyless: "keyless" in input.connection,
    });
  });
  return { id };
}

/** Renames a custom provider and replaces its models, and its endpoint and key when given. */
export async function updateCustomProvider(
  db: Database["db"],
  cipher: CredentialCipher,
  tenantId: string,
  id: string,
  input: CustomProviderUpdate,
): Promise<void> {
  await db.transaction(async (tx) => {
    const current = await owned(tx, tenantId, id);
    const { connection } = input;
    await tx
      .update(customModelProvider)
      .set({
        name: input.name,
        models: input.models,
        ...(connection === undefined
          ? {}
          : { keyless: "keyless" in connection }),
      })
      .where(eq(customModelProvider.id, id));
    if (connection === undefined) return;
    const credentialId = await keyFor(tx, cipher, tenantId, connection);
    await tx
      .update(modelProvider)
      .set({
        kind: connection.api,
        baseUrl: connection.baseURL,
        credentialId,
        updatedAt: new Date(),
      })
      .where(eq(modelProvider.id, current.modelProviderId));
    await dropKey(tx, cipher, current.credentialId);
  });
}

/** Removes a custom provider with its connection and the key it ran on. */
export async function removeCustomProvider(
  db: Database["db"],
  cipher: CredentialCipher,
  tenantId: string,
  id: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const current = await owned(tx, tenantId, id);
    // The custom provider's own row goes with its connection.
    await tx
      .delete(modelProvider)
      .where(eq(modelProvider.id, current.modelProviderId));
    await dropKey(tx, cipher, current.credentialId);
  });
}
