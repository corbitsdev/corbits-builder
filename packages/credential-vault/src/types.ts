// The vault's types, apart from index.ts so the modules that implement it read them without a
// cycle through the entry.
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

export type CredentialKind =
  | "api-key"
  | "http"
  | "http-header"
  | "ssh"
  | "oauth";

export type StoredCredential = {
  id: string;
  tenantId: string;
  ownerUserId: string | null;
  name: string;
  kind: CredentialKind;
  metadata: Record<string, unknown>;
  status: "active" | "revoked" | "expired";
  expiresAt: Date | null;
  createdAt: Date;
};

export type CredentialMaterial =
  | { kind: "api-key"; value: string }
  | { kind: "http"; origin: string; token: string }
  | {
      kind: "http-header";
      origin: string;
      header: string;
      prefix?: string;
      value: string;
    }
  | {
      kind: "ssh";
      /** The server as `ssh://host:port`, which `sshOrigin` of `./mediation` writes. */
      address: string;
      user: string;
      privateKey: string;
      hostKey: string;
    }
  | {
      kind: "oauth";
      accessToken: string;
      refreshToken?: string;
      accountId?: string;
      expiresAt?: Date;
    };

/**
 * Seals material at rest. `aad` binds a ciphertext to the row and column it was sealed for, so it
 * cannot be moved to another row.
 */
export interface CredentialCipher {
  encrypt(plaintext: string, aad: string): Promise<string>;
  decrypt(sealed: string, aad: string): Promise<string>;
}

export interface Vault {
  /** Throws CredentialNameTakenError when the tenant already has a credential of that name. */
  put(input: {
    tenantId: string;
    ownerUserId?: string;
    name: string;
    material: CredentialMaterial;
    metadata?: Record<string, unknown>;
  }): Promise<StoredCredential>;
  get(id: string): Promise<StoredCredential | undefined>;
  /** The credential the tenant itself holds under exactly this name, whatever its status. */
  named(tenantId: string, name: string): Promise<StoredCredential | undefined>;
  list(
    tenantId: string,
    page: { cursor?: string; limit?: number },
  ): Promise<{ data: StoredCredential[]; nextCursor: string | null }>;
  remove(id: string): Promise<void>;
  /** Nearest tenant first along the chain; only an active credential resolves. */
  resolve(
    tenantChain: readonly string[],
    name: string,
  ): Promise<StoredCredential | undefined>;
  material(id: string): Promise<CredentialMaterial>;
  replaceMaterial(id: string, material: CredentialMaterial): Promise<void>;
  /** Replaces the credential's non-secret metadata. */
  setMetadata(id: string, metadata: Record<string, unknown>): Promise<void>;
  /**
   * Revokes the credential, or makes a revoked or expired one active again. Expiry is the
   * vault's to set, from the material's own time.
   */
  setStatus(id: string, status: "active" | "revoked"): Promise<void>;
}

/**
 * Any drizzle Postgres handle. Every query names its table, so the hub passes the database it
 * already has, whatever schema it was built with.
 */
export type VaultDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
