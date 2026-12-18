// The server's own model provider keys, seeded into the install root so every workspace and
// project inherits them.
import type { Vault } from "@corbits-builder/credential-vault";
import { getLogger } from "@corbits-builder/log";
import type { ServerProviderKeys } from "../config/install-root.ts";
import {
  MODEL_PROVIDERS,
  modelProvider as providerEntry,
} from "../config/models.ts";
import type { Database } from "../db/index.ts";
import { modelProvider } from "../db/schema.ts";
import { newId } from "../lib/id.ts";
import { ORIGIN_KEY } from "./providers.ts";

const log = getLogger(["corbits-builder", "hub", "server-provider-keys"]);

// The rows a connection made in Settings writes (the credential and the model connection bound to
// it), owned by the root so every workspace and project inherits them.
async function seedProviderKey(
  db: Database["db"],
  vault: Vault,
  rootId: string,
  key: ServerProviderKeys["keys"][number],
): Promise<void> {
  const entry = providerEntry(MODEL_PROVIDERS, key.provider);
  if (!entry) throw new Error(`no model provider ${key.provider}`);
  const baseUrl = entry.baseURL;
  const name = `provider:${entry.id}`;
  // The key reaches only the origin it is configured for (credentials/model-providers.ts).
  const metadata = { [ORIGIN_KEY]: new URL(baseUrl).origin };
  let credentialId = (await vault.named(rootId, name))?.id;
  if (credentialId === undefined) {
    credentialId = (
      await vault.put({
        tenantId: rootId,
        name,
        material: { kind: "api-key", value: key.secret },
        metadata,
      })
    ).id;
  } else {
    await vault.setMetadata(credentialId, metadata);
    const material = await vault.material(credentialId);
    if (material.kind !== "api-key" || material.value !== key.secret) {
      await vault.replaceMaterial(credentialId, {
        kind: "api-key",
        value: key.secret,
      });
      log.info("Server provider key {env} changed; credential updated", {
        env: key.env,
      });
    }
  }
  await db
    .insert(modelProvider)
    .values({
      id: newId("model_provider"),
      tenantId: rootId,
      name: entry.id,
      kind: entry.plugin,
      baseUrl,
      credentialId,
    })
    .onConflictDoUpdate({
      target: [modelProvider.tenantId, modelProvider.name],
      set: { baseUrl, credentialId, updatedAt: new Date() },
    });
}

/**
 * Seeds the server's provider keys into the install root, replacing a key whose value changed.
 * Only the hub process seeds, so a worker with other keys never overwrites the hub's.
 */
export async function seedServerProviderKeys(
  db: Database["db"],
  vault: Vault,
  rootId: string,
  keys: ServerProviderKeys,
): Promise<void> {
  if (!keys.enabled) return;
  for (const key of keys.keys) await seedProviderKey(db, vault, rootId, key);
  for (const name of keys.unsupported)
    log.info("Server provider key {name} is not supported yet", { name });
}
