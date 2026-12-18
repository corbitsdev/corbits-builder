/**
 * Where the hub writes a plugin's credential itself: a server key it proved, a sign-in it finished.
 * Each is the vault credential named `plugin.<name>` in the tenant, as a person's pasted key is, so
 * a run resolves what the hub wrote exactly as it resolves what a person saved.
 */
import type {
  CredentialMaterial,
  StoredCredential,
  Vault,
} from "@corbits-builder/credential-vault";
import { credentialProvider } from "@corbits-builder/plugin";

/**
 * The credential `tenantId` itself has under a plugin credential's name, whatever its status.
 * undefined when it has none, even if a tenant above it does.
 */
export function heldPluginCredential(
  vault: Vault,
  tenantId: string,
  name: string,
): Promise<StoredCredential | undefined> {
  return vault.named(tenantId, credentialProvider(name));
}

/** A non-secret value of a credential's metadata, such as a server key's public half. */
export function credentialMetadata(
  held: { metadata: Record<string, unknown> },
  key: string,
) {
  const kept = held.metadata[key];
  return typeof kept === "string" ? kept : undefined;
}

/**
 * Puts `material` in `existing`, the credential `tenantId` holds under the plugin credential `name`,
 * active and with `metadata`, or saves a new tenant-owned one there when it holds none. The caller
 * has read `existing` and decided it may be replaced. Returns the credential's id. Give it a vault
 * on a transaction, so the material, metadata and status change together.
 */
export async function holdPluginCredential(
  vault: Vault,
  held: {
    tenantId: string;
    name: string;
    material: CredentialMaterial;
    metadata: Record<string, string>;
  },
  existing: StoredCredential | undefined,
): Promise<string> {
  if (existing === undefined)
    return (
      await vault.put({
        tenantId: held.tenantId,
        name: credentialProvider(held.name),
        material: held.material,
        metadata: held.metadata,
      })
    ).id;
  await vault.replaceMaterial(existing.id, held.material);
  await vault.setMetadata(existing.id, held.metadata);
  await vault.setStatus(existing.id, "active");
  return existing.id;
}
