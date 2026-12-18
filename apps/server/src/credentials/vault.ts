import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { currentProvider } from "@corbits-builder/schemas/models";
import { readDoc, writeDoc } from "../db/db.ts";
import { env, readEnv } from "../db/environment.ts";
import { createSerialQueue } from "../db/serial-queue.ts";

export type Stamped = {
  id: string;
  tenantId: string;
  createdAt: string;
  updatedAt: string;
};
export type ProviderRow = Stamped & {
  name: string;
  plugin: string;
  apiBaseUrl: string | null;
};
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
type SealedMaterial = Pick<
  CredentialRow,
  | "providerId"
  | "type"
  | "status"
  | "expiresAt"
  | "metadata"
  | "sealed"
  | "sealedRefresh"
>;

const now = () => new Date().toISOString();
export const stamp = (tenantId: string): Stamped => ({
  id: crypto.randomUUID(),
  tenantId,
  createdAt: now(),
  updatedAt: now(),
});

const HEX_KEY_64 = /^[0-9a-fA-F]{64}$/;

async function deriveConfiguredKey(
  configured: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (HEX_KEY_64.test(configured)) {
    const bytes = new Uint8Array(new ArrayBuffer(32));
    bytes.set(Buffer.from(configured, "hex"));
    return bytes;
  }
  const utf8 = new TextEncoder().encode(configured);
  if (utf8.byteLength === 32) {
    const bytes = new Uint8Array(new ArrayBuffer(32));
    bytes.set(utf8);
    return bytes;
  }
  const digest = await crypto.subtle.digest("SHA-256", utf8);
  return new Uint8Array(digest);
}

// The sealing key stays on the host, apart from the database, so a copy of the database alone
// opens no secret.
async function loadKey(
  path: string,
  hasEncryptedData: boolean,
): Promise<CryptoKey> {
  const configured =
    env.CREDENTIAL_ENCRYPTION_KEY ?? readEnv("CREDENTIAL_ENCRYPTION_KEY");
  if (configured !== undefined && configured !== "") {
    const raw = await deriveConfiguredKey(configured);
    return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
  }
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
      if (
        typeof cause === "object" &&
        cause !== null &&
        "code" in cause &&
        cause.code === "EEXIST"
      ) {
        raw = new Uint8Array(await Bun.file(path).arrayBuffer());
      } else {
        throw cause;
      }
    }
  }
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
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
      ...(raw?.revokedSecretIds
        ? { revokedSecretIds: raw.revokedSecretIds }
        : {}),
    };
    for (const row of data.providers) {
      if (row.plugin === "codex" && row.name === "byok-codex")
        row.name = "byok-chatgpt";
      row.plugin = currentProvider(row.plugin);
    }
    for (const row of data.catalog) row.plugin = currentProvider(row.plugin);
    for (const row of data.credentials) {
      row.providerId = currentProvider(row.providerId);
      // Legacy ChatGPT sign-ins were saved as "oauth"; normalize them to "oauth_token" on read.
      if (row.type === "oauth") row.type = "oauth_token";
    }
    const vault = new Vault(
      await loadKey(keyPath, data.credentials.length > 0),
      data,
    );
    const sample = data.credentials.find((row) => row.sealed.length > 0);
    if (sample) {
      try {
        await vault.open(sample.sealed, `${sample.tenantId}:${sample.id}`);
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

  private readonly enqueue = createSerialQueue();

  save(): Promise<void> {
    return this.enqueue(() => writeDoc("vault", this.data));
  }

  async seal(secret: string, aad?: string): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const additionalData =
      aad !== undefined ? new TextEncoder().encode(aad) : undefined;
    const sealed = new Uint8Array(
      await crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv,
          ...(additionalData ? { additionalData } : {}),
        },
        this.key,
        new TextEncoder().encode(secret),
      ),
    );
    return Buffer.concat([iv, sealed]).toString("base64");
  }

  async open(sealed: string, aad?: string): Promise<string> {
    const bytes = Buffer.from(sealed, "base64");
    const iv = bytes.subarray(0, 12);
    const ciphertext = bytes.subarray(12);
    if (aad !== undefined) {
      try {
        const plain = await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv,
            additionalData: new TextEncoder().encode(aad),
          },
          this.key,
          ciphertext,
        );
        return new TextDecoder().decode(plain);
      } catch {
        // Fall back to legacy rows sealed before row-bound AAD was introduced.
      }
    }
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      this.key,
      ciphertext,
    );
    return new TextDecoder().decode(plain);
  }

  /** Whether a credential belongs to a user-defined secret rather than a model or plugin provider. */
  isUserSecretCredential(tenantId: string, credentialId: string): boolean {
    if (credentialId.startsWith("user-secret:")) return true;
    const row = this.data.credentials.find(
      (credential) =>
        credential.id === credentialId && credential.tenantId === tenantId,
    );
    if (
      row &&
      (row.type === "user_secret" ||
        row.providerId === "user-secret" ||
        row.providerId.startsWith("user-secret:"))
    ) {
      return true;
    }
    return this.data.userSecrets.some(
      (secret) =>
        secret.tenantId === tenantId &&
        (secret.credentialId === credentialId || secret.id === credentialId),
    );
  }

  /** Whether a credential exists and is currently active for the tenant. */
  isActive(tenantId: string, credentialId: string): boolean {
    return this.data.credentials.some(
      (credential) =>
        credential.id === credentialId &&
        credential.tenantId === tenantId &&
        credential.status === "active",
    );
  }

  /** The secret behind a credential, for the agent loop and plugin commands on the host only. */
  async secretOf(
    tenantId: string,
    credentialId: string,
  ): Promise<string | undefined> {
    const row = this.data.credentials.find(
      (credential) =>
        credential.id === credentialId &&
        credential.tenantId === tenantId &&
        credential.status === "active",
    );
    return row ? this.open(row.sealed, `${tenantId}:${row.id}`) : undefined;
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
    const stamped = stamp(input.tenantId);
    const aad = `${input.tenantId}:${stamped.id}`;
    const row: CredentialRow = {
      ...stamped,
      providerId: input.providerId,
      name: input.name,
      type: input.type,
      description: input.description ?? null,
      status: "active",
      expiresAt: input.expiresAt ?? null,
      metadata: input.metadata ?? null,
      sealed: await this.seal(input.secret, aad),
      sealedRefresh:
        input.refresh === undefined
          ? null
          : await this.seal(input.refresh, `${aad}:refresh`),
    };
    this.data.credentials.push(row);
    await this.save();
    return row;
  }

  /** Swaps a credential's secret, as a refreshed sign-in does. */
  async replaceSecret(
    tenantId: string,
    credentialId: string,
    secret: string,
  ): Promise<void> {
    const row = this.data.credentials.find(
      (credential) =>
        credential.id === credentialId && credential.tenantId === tenantId,
    );
    if (!row) throw new Error(`no credential ${credentialId}`);
    row.sealed = await this.seal(secret, `${tenantId}:${row.id}`);
    row.updatedAt = now();
    await this.save();
  }

  /** The refresh token behind a signed-in credential, for the host only. */
  async refreshOf(
    tenantId: string,
    credentialId: string,
  ): Promise<string | undefined> {
    const row = this.data.credentials.find(
      (credential) =>
        credential.id === credentialId &&
        credential.tenantId === tenantId &&
        credential.status === "active",
    );
    return row?.sealedRefresh
      ? this.open(row.sealedRefresh, `${tenantId}:${row.id}:refresh`)
      : undefined;
  }

  /**
   * Every secret the vault holds, active or revoked, in every workspace, opened: what a debug bundle
   * is scrubbed of. For the host only.
   */
  async secretValues(): Promise<string[]> {
    const values: string[] = [];
    for (const row of this.data.credentials) {
      const aad = `${row.tenantId}:${row.id}`;
      if (row.sealed !== "") values.push(await this.open(row.sealed, aad));
      if (row.sealedRefresh)
        values.push(await this.open(row.sealedRefresh, `${aad}:refresh`));
    }
    return values;
  }

  /** The active credential a tenant has under a name, as the credential routes resolve it. */
  held(tenantId: string, name: string): CredentialRow | undefined {
    return this.data.credentials.find(
      (row) =>
        row.tenantId === tenantId &&
        row.name === name &&
        row.status === "active" &&
        !this.isUserSecretCredential(tenantId, row.id),
    );
  }

  providerOf(credential: CredentialRow): ProviderRow | undefined {
    return this.data.providers.find(
      (row) =>
        row.id === credential.providerId &&
        row.tenantId === credential.tenantId,
    );
  }

  /**
   * Puts a secret in the tenant's credential of this name, under its provider of that name made or
   * updated to send it through `shape`, or saves a new one. A person's form writes the same rows.
   * With `replaces`, nothing is written unless the credential still holds that sealed secret.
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
    replaces?: string;
  }): Promise<CredentialRow | undefined> {
    const existing = this.held(input.tenantId, input.name);
    const stamped = existing ?? stamp(input.tenantId);
    const aad = `${input.tenantId}:${stamped.id}`;
    const secret = await this.seal(input.secret, aad);
    const sealedRefresh =
      input.refresh === undefined
        ? null
        : await this.seal(input.refresh, `${aad}:refresh`);
    // Sealing yields, so this check and the writes below stay in one synchronous step.
    if (
      input.replaces !== undefined &&
      this.held(input.tenantId, input.name)?.sealed !== input.replaces
    )
      return undefined;
    let provider = this.data.providers.find(
      (row) => row.tenantId === input.tenantId && row.name === input.name,
    );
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
      sealed: secret,
      sealedRefresh,
    };
    const row: CredentialRow = existing ?? {
      ...stamped,
      name: input.name,
      description: null,
      ...sealed,
    };
    if (existing) Object.assign(existing, sealed, { updatedAt: now() });
    else this.data.credentials.push(row);
    await this.save();
    return row;
  }

  /** Revokes the tenant's credential of this name only while it still holds `sealed`. */
  async revoke(tenantId: string, name: string, sealed: string): Promise<void> {
    const row = this.held(tenantId, name);
    if (row?.sealed !== sealed) return;
    Object.assign(row, { status: "revoked", updatedAt: now() });
    await this.save();
  }

  putSecret(
    tenantId: string,
    name: string,
    secret: string,
    description?: string | null,
  ): Promise<CredentialRow> {
    return this.addCredential({
      tenantId,
      providerId: "user-secret",
      name,
      type: "user_secret",
      secret,
      description: description ?? null,
    });
  }

  deleteSecret(tenantId: string, credentialId: string): Promise<void> {
    return this.drop(tenantId, credentialId);
  }

  /** Deletes a tenant's credential, and the provider of a server key, which names that one server. */
  async drop(tenantId: string, credentialId: string): Promise<void> {
    const row = this.data.credentials.find(
      (credential) =>
        credential.id === credentialId && credential.tenantId === tenantId,
    );
    if (!row) return;
    this.data.credentials = this.data.credentials.filter(
      (credential) => credential !== row,
    );
    this.data.providers = this.data.providers.filter(
      (provider) =>
        !(
          provider.id === row.providerId &&
          provider.tenantId === tenantId &&
          provider.plugin === "ssh"
        ),
    );
    await this.save();
  }
}
