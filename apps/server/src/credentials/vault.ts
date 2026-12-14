import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { readDoc, writeDoc } from "../db/db.ts";

export type Stamped = { id: string; tenantId: string; createdAt: string; updatedAt: string };
export type ProviderRow = Stamped & { name: string; plugin: string; apiBaseUrl: string | null };
export type CredentialRow = Stamped & {
  providerId: string;
  name: string;
  type: string;
  description: string | null;
  status: "active" | "revoked";
  expiresAt: string | null;
  metadata: Record<string, unknown> | null;
  /** AES-GCM sealed, base64 of iv then ciphertext. Never leaves this module unsealed except to the agent loop. */
  sealed: string;
  sealedRefresh: string | null;
};
export type CatalogRow = Stamped & {
  name: string;
  plugin: string;
  baseURL: string;
  credentialId: string | null;
  disabled: boolean;
};

export type UserSecretRow = {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  allowedHost: string | null;
  headerName: string;
  credentialId: string;
  createdAt: string;
};

type VaultFile = {
  providers: ProviderRow[];
  credentials: CredentialRow[];
  catalog: CatalogRow[];
  userSecrets: UserSecretRow[];
  revokedSecretIds?: string[];
};
type SealedMaterial = Pick<CredentialRow, "providerId" | "type" | "status" | "expiresAt" | "metadata" | "sealed" | "sealedRefresh">;

const now = () => new Date().toISOString();
export const stamp = (tenantId: string): Stamped => ({ id: crypto.randomUUID(), tenantId, createdAt: now(), updatedAt: now() });

// The sealing key stays on the host, apart from the database, so a copy of the database alone
// opens no secret.
async function loadKey(path: string, hasEncryptedData: boolean): Promise<CryptoKey> {
  const file = Bun.file(path);
  let raw: Uint8Array<ArrayBuffer>;
  if (await file.exists()) raw = new Uint8Array(await file.arrayBuffer());
  else {
    if (hasEncryptedData) {
      throw new Error(
        `Vault key file is missing at ${path}, but the database already contains encrypted credentials. Restore the original vault key file before starting the server.`,
      );
    }
    raw = crypto.getRandomValues(new Uint8Array(32));
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, raw, { mode: 0o600, flag: "wx" });
      await chmod(path, 0o600);
    } catch (cause) {
      if (typeof cause === "object" && cause !== null && "code" in cause && cause.code === "EEXIST") {
        raw = new Uint8Array(await Bun.file(path).arrayBuffer());
      } else {
        throw cause;
      }
    }
  }
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

let activeVault: Vault | undefined;
export const currentVault = (): Vault | undefined => activeVault;

/** Model keys, logins and plugin keys, kept encrypted. Responses carry metadata only. */
export class Vault {
  private constructor(
    private readonly key: CryptoKey,
    readonly data: VaultFile,
  ) {}

  static async open(keyPath: string): Promise<Vault> {
    const raw = await readDoc<Partial<VaultFile>>("vault");
    const data: VaultFile = {
      providers: raw?.providers ?? [],
      credentials: raw?.credentials ?? [],
      catalog: raw?.catalog ?? [],
      userSecrets: raw?.userSecrets ?? [],
      ...(raw?.revokedSecretIds ? { revokedSecretIds: raw.revokedSecretIds } : {}),
    };
    // ChatGPT sign-ins were saved as "oauth", a type Interchange's credential shape refuses, so the
    // whole credential list failed to read; they take its name for a sign-in.
    for (const row of data.credentials) if (row.type === "oauth") row.type = "oauth_token";
    const vault = new Vault(await loadKey(keyPath, data.credentials.length > 0), data);
    const sample = data.credentials.find((row) => row.sealed.length > 0);
    if (sample) {
      try {
        await vault.open(sample.sealed);
      } catch (cause) {
        throw new Error(
          `Vault key at ${keyPath} could not decrypt existing credentials. Restore the matching vault key file before starting the server.`,
          { cause },
        );
      }
    }
    activeVault = vault;
    return vault;
  }

  async save() {
    await writeDoc("vault", this.data);
  }

  async seal(secret: string): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.key, new TextEncoder().encode(secret)));
    return Buffer.concat([iv, sealed]).toString("base64");
  }

  async open(sealed: string): Promise<string> {
    const bytes = Buffer.from(sealed, "base64");
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, this.key, bytes.subarray(12));
    return new TextDecoder().decode(plain);
  }

  /** Whether a credential belongs to a user-defined secret rather than a model or plugin provider. */
  isUserSecretCredential(tenantId: string, credentialId: string): boolean {
    if (credentialId.startsWith("user-secret:")) return true;
    const row = this.data.credentials.find((credential) => credential.id === credentialId && credential.tenantId === tenantId);
    if (row && (row.type === "user_secret" || row.providerId === "user-secret" || row.providerId.startsWith("user-secret:"))) {
      return true;
    }
    return this.data.userSecrets.some(
      (secret) => secret.tenantId === tenantId && (secret.credentialId === credentialId || secret.id === credentialId),
    );
  }

  /** Whether a credential exists and is currently active for the tenant. */
  isActive(tenantId: string, credentialId: string): boolean {
    return this.data.credentials.some(
      (credential) => credential.id === credentialId && credential.tenantId === tenantId && credential.status === "active",
    );
  }

  /** The secret behind a credential, for the agent loop and plugin commands on the host only. */
  async secretOf(tenantId: string, credentialId: string): Promise<string | undefined> {
    const row = this.data.credentials.find(
      (credential) => credential.id === credentialId && credential.tenantId === tenantId && credential.status === "active",
    );
    return row ? this.open(row.sealed) : undefined;
  }

  async addCredential(input: {
    tenantId: string;
    providerId: string;
    name: string;
    type: string;
    secret: string;
    refresh?: string;
    expiresAt?: string | null;
    metadata?: Record<string, unknown> | null;
    description?: string | null;
  }): Promise<CredentialRow> {
    const row: CredentialRow = {
      ...stamp(input.tenantId),
      providerId: input.providerId,
      name: input.name,
      type: input.type,
      description: input.description ?? null,
      status: "active",
      expiresAt: input.expiresAt ?? null,
      metadata: input.metadata ?? null,
      sealed: await this.seal(input.secret),
      sealedRefresh: input.refresh === undefined ? null : await this.seal(input.refresh),
    };
    this.data.credentials.push(row);
    await this.save();
    return row;
  }

  /** Swaps a credential's secret, as a refreshed sign-in does. */
  async replaceSecret(tenantId: string, credentialId: string, secret: string): Promise<void> {
    const row = this.data.credentials.find((credential) => credential.id === credentialId && credential.tenantId === tenantId);
    if (!row) throw new Error(`no credential ${credentialId}`);
    row.sealed = await this.seal(secret);
    row.updatedAt = now();
    await this.save();
  }

  /** The refresh token behind a signed-in credential, for the host only. */
  async refreshOf(tenantId: string, credentialId: string): Promise<string | undefined> {
    const row = this.data.credentials.find(
      (credential) => credential.id === credentialId && credential.tenantId === tenantId && credential.status === "active",
    );
    return row?.sealedRefresh ? this.open(row.sealedRefresh) : undefined;
  }

  /** The active credential a tenant has under a name, as the credential routes resolve it. */
  held(tenantId: string, name: string): CredentialRow | undefined {
    return this.data.credentials.find(
      (row) => row.tenantId === tenantId && row.name === name && row.status === "active" && !this.isUserSecretCredential(tenantId, row.id),
    );
  }

  providerOf(credential: CredentialRow): ProviderRow | undefined {
    return this.data.providers.find((row) => row.id === credential.providerId && row.tenantId === credential.tenantId);
  }

  /**
   * Puts a secret in the tenant's credential of this name, under its provider of that name made or
   * updated to send it through `shape`, or saves a new one. A person's form writes the same rows.
   */
  async hold(input: {
    tenantId: string;
    name: string;
    shape: { plugin: string; apiBaseUrl: string };
    type: string;
    secret: string;
    refresh?: string | undefined;
    expiresAt?: string | null;
    metadata: Record<string, unknown> | null;
  }): Promise<CredentialRow> {
    let provider = this.data.providers.find((row) => row.tenantId === input.tenantId && row.name === input.name);
    if (!provider) {
      provider = { ...stamp(input.tenantId), name: input.name, ...input.shape };
      this.data.providers.push(provider);
    } else Object.assign(provider, input.shape, { updatedAt: now() });
    const sealed: SealedMaterial = {
      providerId: provider.id,
      type: input.type,
      status: "active",
      expiresAt: input.expiresAt ?? null,
      metadata: input.metadata,
      sealed: await this.seal(input.secret),
      sealedRefresh: input.refresh === undefined ? null : await this.seal(input.refresh),
    };
    const existing = this.held(input.tenantId, input.name);
    const row: CredentialRow = existing ?? { ...stamp(input.tenantId), name: input.name, description: null, ...sealed };
    if (existing) Object.assign(existing, sealed, { updatedAt: now() });
    else this.data.credentials.push(row);
    await this.save();
    return row;
  }

  putSecret(tenantId: string, name: string, secret: string, description?: string | null): Promise<CredentialRow> {
    return this.addCredential({ tenantId, providerId: "user-secret", name, type: "user_secret", secret, description: description ?? null });
  }

  deleteSecret(tenantId: string, credentialId: string): Promise<void> {
    return this.drop(tenantId, credentialId);
  }

  /** Deletes a tenant's credential, and the provider of a server key, which names that one server. */
  async drop(tenantId: string, credentialId: string): Promise<void> {
    const row = this.data.credentials.find((credential) => credential.id === credentialId && credential.tenantId === tenantId);
    if (!row) return;
    this.data.credentials = this.data.credentials.filter((credential) => credential !== row);
    this.data.providers = this.data.providers.filter(
      (provider) => !(provider.id === row.providerId && provider.tenantId === tenantId && provider.plugin === "ssh"),
    );
    await this.save();
  }
}
