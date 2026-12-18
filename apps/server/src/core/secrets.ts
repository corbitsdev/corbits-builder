import { createCryptoWebcrypto } from "@corbits-experimental/core-adapter-crypto-webcrypto";
import {
  aborted,
  envelopeHash,
  failed,
  type Crypto,
  type PortContext,
  type PortResult,
  type Secrets,
} from "@corbits-experimental/core-protocol";
import type { CredentialRow, Vault } from "../credentials/vault.ts";

export interface VaultSecretsOptions {
  readonly vault: Vault;
  readonly crypto?: Crypto;
  /** Default tenant when a run context has no tenantId label. */
  readonly tenantId?: string;
  /** Optional authorization predicate per agent and credential. */
  readonly allow?: (
    agent: string,
    credential: CredentialRow,
    context: PortContext,
  ) => boolean;
}

const encoder = new TextEncoder();

function refuse(code: string, message: string): PortResult<never> {
  return failed({ code, message, retryable: false });
}

function tenantOf(
  context: PortContext,
  fallback: string | undefined,
): string | undefined {
  return context.labels?.workspaceId ?? context.labels?.tenantId ?? fallback;
}

function findActiveByHandle(
  vault: Vault,
  tenantId: string,
  handle: string,
): CredentialRow | undefined {
  const direct = vault.data.credentials.find(
    (row) =>
      row.tenantId === tenantId &&
      row.status === "active" &&
      (row.id === handle || row.name === handle),
  );
  if (direct) return direct;

  const userSecret = vault.data.userSecrets.find(
    (secret) =>
      secret.tenantId === tenantId &&
      (secret.id === handle || secret.name === handle),
  );
  if (!userSecret) return undefined;

  return vault.data.credentials.find(
    (row) =>
      row.tenantId === tenantId &&
      row.status === "active" &&
      row.id === userSecret.credentialId,
  );
}

function findActiveById(
  vault: Vault,
  tenantId: string,
  credentialId: string,
): CredentialRow | undefined {
  return vault.data.credentials.find(
    (row) =>
      row.tenantId === tenantId &&
      row.status === "active" &&
      row.id === credentialId,
  );
}

/**
 * Core Secrets port backed dynamically by Builder's encrypted Vault.
 * Sealing binds the recipient public key as AES-GCM AAD via WebCrypto.
 */
export function createVaultSecrets(options: VaultSecretsOptions): Secrets {
  const crypto = options.crypto ?? createCryptoWebcrypto();
  const { vault, tenantId: defaultTenantId, allow } = options;

  return {
    async resolve({ handle, agent }, context, signal) {
      if (signal.aborted) return aborted();
      const tenantId = tenantOf(context, defaultTenantId);
      if (!tenantId) return refuse("not-found", `no credential ${handle}`);

      const row = findActiveByHandle(vault, tenantId, handle);
      if (!row) return refuse("not-found", `no credential ${handle}`);
      if (allow && !allow(agent, row, context)) {
        return refuse("denied", `${agent} may not use ${handle}`);
      }
      return {
        ok: true,
        output: { credentialId: row.id, version: row.updatedAt },
      };
    },

    async seal(
      { credentialId, version, recipientPublicKey, agent },
      context,
      signal,
    ) {
      if (signal.aborted) return aborted();
      const tenantId = tenantOf(context, defaultTenantId);
      if (!tenantId)
        return refuse("not-found", `no credential ${credentialId}`);

      const row = findActiveById(vault, tenantId, credentialId);
      if (!row) return refuse("not-found", `no credential ${credentialId}`);
      if (allow && !allow(agent, row, context)) {
        return refuse("denied", `${agent} may not use ${credentialId}`);
      }
      if (row.updatedAt !== version) {
        return refuse(
          "stale-version",
          `${credentialId} is not at version ${version}`,
        );
      }

      let secret: string;
      try {
        secret = await vault.open(row.sealed, `${row.tenantId}:${row.id}`);
      } catch {
        return refuse("seal-failed", "could not open vault credential");
      }

      let envelope: string;
      try {
        envelope = await crypto.seal(
          {
            recipientPublicKey,
            plaintext: encoder.encode(secret),
            aad: recipientPublicKey,
          },
          signal,
        );
      } catch {
        if (signal.aborted) return aborted();
        return refuse("seal-failed", "could not seal for this recipient");
      }

      return {
        ok: true,
        output: { envelope, envelopeHash: await envelopeHash(envelope) },
      };
    },
  };
}
