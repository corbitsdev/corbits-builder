import { type } from "arktype";
import type { CatalogRow, CredentialRow, ProviderRow, Vault } from "../credentials/vault.ts";
import { db, readDoc, writeDoc } from "./db.ts";
import { env } from "./environment.ts";

export const LEGACY_CREDENTIAL_MIGRATION_DOC = "legacy_credentials_migration";

const LegacyCredentialMigrationMarker = type({
  completed: "boolean",
  "completedAt?": "string",
  migratedProviderIds: "string[]",
  migratedCredentialIds: "string[]",
  migratedCatalogIds: "string[]",
});

type MigrationMarker = typeof LegacyCredentialMigrationMarker.infer;

const AEAD_PREFIX = "enc:aead:";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEX_KEY_PATTERN = /^[0-9a-f]{64}$/i;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

const LegacyProviderRow = type({
  id: "string > 0",
  tenant_id: "string > 0",
  name: "string > 0",
  plugin: "string > 0",
  "api_base_url?": "string | null",
  "created_at?": "unknown",
  "updated_at?": "unknown",
});

const LegacyCredentialRow = type({
  id: "string > 0",
  tenant_id: "string > 0",
  provider_id: "string > 0",
  name: "string > 0",
  type: "string > 0",
  "description?": "string | null",
  secret: "string > 0",
  "refresh_secret?": "string | null",
  "expires_at?": "unknown",
  "status?": "string | null",
  "metadata?": "unknown",
  "created_at?": "unknown",
  "updated_at?": "unknown",
});

const LegacyModelProviderRow = type({
  id: "string > 0",
  tenant_id: "string > 0",
  name: "string > 0",
  plugin: "string > 0",
  base_url: "string > 0",
  "credential_id?": "string | null",
  "disabled?": "boolean | null",
  "created_at?": "unknown",
  "updated_at?": "unknown",
});

export type LegacyCredentialMigrationResult = {
  providersMigrated: number;
  credentialsMigrated: number;
  catalogMigrated: number;
  skipped: number;
};

export type LegacyCredentialMigrationOptions = {
  encryptionKeyHex?: string;
  log?: (line: string) => void;
};

function defaultLog(line: string): void {
  process.stderr.write(`${line}\n`);
}

function parseOptionalIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return null;
}

function toIsoTimestamp(value: unknown): string {
  return parseOptionalIso(value) ?? new Date().toISOString();
}

function decodeHexKey(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i += 1) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

async function computeKeyId(keyBytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", keyBytes));
  return Array.from(digest.subarray(0, 4), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const credentialAad = (id: string, column: "secret" | "refreshSecret") => JSON.stringify(["credential-secret", id, column]);

async function decryptLegacyAead(
  cryptoKey: CryptoKey,
  expectedKeyId: string,
  ciphertext: string,
  credentialId: string,
  column: "secret" | "refreshSecret",
): Promise<string> {
  if (!ciphertext.startsWith(AEAD_PREFIX)) {
    throw new Error("Value is not an enc:aead ciphertext.");
  }
  const rest = ciphertext.slice(AEAD_PREFIX.length);
  const separator = rest.indexOf(":");
  if (separator === -1) {
    throw new Error("Malformed legacy ciphertext.");
  }
  const keyId = rest.slice(0, separator);
  if (keyId !== expectedKeyId) {
    throw new Error("Legacy ciphertext key id does not match CREDENTIAL_ENCRYPTION_KEY.");
  }
  const blob = new Uint8Array(Buffer.from(rest.slice(separator + 1), "base64"));
  if (blob.length < IV_BYTES + TAG_BYTES) {
    throw new Error("Legacy ciphertext is truncated.");
  }
  const iv = blob.subarray(0, IV_BYTES);
  const sealed = blob.subarray(IV_BYTES);
  const aad = utf8Encoder.encode(credentialAad(credentialId, column));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    cryptoKey,
    sealed,
  );
  return utf8Decoder.decode(plain);
}

async function relationExists(qualifiedName: string): Promise<boolean> {
  const rows: unknown = await db`select to_regclass(${qualifiedName}) as reg`;
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const first: unknown = rows[0];
  if (typeof first !== "object" || first === null || !("reg" in first)) return false;
  return first.reg !== null && first.reg !== undefined;
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readMigrationMarker(): Promise<MigrationMarker> {
  const raw = await readDoc<unknown>(LEGACY_CREDENTIAL_MIGRATION_DOC);
  const parsed = raw === undefined ? undefined : LegacyCredentialMigrationMarker(raw);
  if (parsed === undefined || parsed instanceof type.errors) {
    return { completed: false, migratedProviderIds: [], migratedCredentialIds: [], migratedCatalogIds: [] };
  }
  return parsed;
}

async function legacyCredentialTableHasRows(): Promise<boolean> {
  const rows: unknown = await db`select 1 as present from public.credential limit 1`;
  return Array.isArray(rows) && rows.length > 0;
}

async function stageLegacyProviders(
  existingIds: ReadonlySet<string>,
  migratedIds: ReadonlySet<string>,
): Promise<{ staged: ProviderRow[]; seenIds: string[] }> {
  if (!(await relationExists("public.provider"))) return { staged: [], seenIds: [] };
  const rows: unknown = await db`
    select id, tenant_id, name, plugin, api_base_url, created_at, updated_at
    from public.provider
    order by created_at asc, id asc
  `;
  if (!Array.isArray(rows)) return { staged: [], seenIds: [] };
  const staged: ProviderRow[] = [];
  const seenIds: string[] = [];
  for (const row of rows) {
    const parsed = LegacyProviderRow(row);
    if (parsed instanceof type.errors) continue;
    if (existingIds.has(parsed.id)) {
      seenIds.push(parsed.id);
      continue;
    }
    if (migratedIds.has(parsed.id)) continue;
    staged.push({
      id: parsed.id,
      tenantId: parsed.tenant_id,
      name: parsed.name,
      plugin: parsed.plugin,
      apiBaseUrl: parsed.api_base_url ?? null,
      createdAt: toIsoTimestamp(parsed.created_at),
      updatedAt: toIsoTimestamp(parsed.updated_at),
    });
    seenIds.push(parsed.id);
  }
  return { staged, seenIds };
}

async function stageLegacyCatalog(
  existingIds: ReadonlySet<string>,
  migratedIds: ReadonlySet<string>,
  knownCredentialIds: ReadonlySet<string>,
  log: (line: string) => void,
): Promise<{ staged: CatalogRow[]; seenIds: string[] }> {
  if (!(await relationExists("public.model_provider"))) return { staged: [], seenIds: [] };
  const rows: unknown = await db`
    select id, tenant_id, name, plugin, base_url, credential_id, disabled, created_at, updated_at
    from public.model_provider
    order by created_at asc, id asc
  `;
  if (!Array.isArray(rows)) return { staged: [], seenIds: [] };
  const staged: CatalogRow[] = [];
  const seenIds: string[] = [];
  for (const row of rows) {
    const parsed = LegacyModelProviderRow(row);
    if (parsed instanceof type.errors) continue;
    if (existingIds.has(parsed.id)) {
      seenIds.push(parsed.id);
      continue;
    }
    if (migratedIds.has(parsed.id)) continue;
    const credentialId = parsed.credential_id ?? null;
    if (credentialId !== null && !knownCredentialIds.has(credentialId)) {
      log(`Skipped legacy model provider ${parsed.id}: referenced credential ${credentialId} is not available.`);
      continue;
    }
    staged.push({
      id: parsed.id,
      tenantId: parsed.tenant_id,
      name: parsed.name,
      plugin: parsed.plugin,
      baseURL: parsed.base_url,
      credentialId,
      disabled: parsed.disabled ?? false,
      createdAt: toIsoTimestamp(parsed.created_at),
      updatedAt: toIsoTimestamp(parsed.updated_at),
    });
    seenIds.push(parsed.id);
  }
  return { staged, seenIds };
}

type StageCredentialOptions = {
  vault: Vault;
  existingIds: ReadonlySet<string>;
  migratedIds: ReadonlySet<string>;
  knownProviderIds: ReadonlySet<string>;
  cryptoKey: CryptoKey;
  expectedKeyId: string;
  log: (line: string) => void;
};

async function stageLegacyCredentialRows(
  options: StageCredentialOptions,
): Promise<{ staged: CredentialRow[]; seenIds: string[]; skipped: number }> {
  const { vault, existingIds, migratedIds, knownProviderIds, cryptoKey, expectedKeyId, log } = options;
  const rows: unknown = await db`
    select id, tenant_id, provider_id, name, type, description, secret, refresh_secret, expires_at, status, metadata, created_at, updated_at
    from public.credential
    order by created_at asc, id asc
  `;
  if (!Array.isArray(rows)) return { staged: [], seenIds: [], skipped: 0 };

  const staged: CredentialRow[] = [];
  const seenIds: string[] = [];
  let skipped = 0;
  for (const row of rows) {
    const parsed = LegacyCredentialRow(row);
    if (parsed instanceof type.errors) continue;
    if (existingIds.has(parsed.id)) {
      seenIds.push(parsed.id);
      continue;
    }
    if (migratedIds.has(parsed.id)) continue;
    if (!knownProviderIds.has(parsed.provider_id)) {
      skipped += 1;
      log(`Skipped legacy credential ${parsed.id}: referenced provider ${parsed.provider_id} is not available.`);
      continue;
    }
    try {
      const plainSecret = await decryptLegacyAead(cryptoKey, expectedKeyId, parsed.secret, parsed.id, "secret");
      const plainRefresh =
        parsed.refresh_secret !== undefined && parsed.refresh_secret !== null
          ? await decryptLegacyAead(cryptoKey, expectedKeyId, parsed.refresh_secret, parsed.id, "refreshSecret")
          : undefined;
      staged.push({
        id: parsed.id,
        tenantId: parsed.tenant_id,
        providerId: parsed.provider_id,
        name: parsed.name,
        type: parsed.type === "oauth" ? "oauth_token" : parsed.type,
        description: parsed.description ?? null,
        status: parsed.status === "active" ? "active" : "revoked",
        expiresAt: parseOptionalIso(parsed.expires_at),
        metadata: (() => {
          const parsedMetadata = parseJsonValue(parsed.metadata);
          return isPlainRecord(parsedMetadata) ? parsedMetadata : null;
        })(),
        sealed: await vault.seal(plainSecret),
        sealedRefresh: plainRefresh === undefined ? null : await vault.seal(plainRefresh),
        createdAt: toIsoTimestamp(parsed.created_at),
        updatedAt: toIsoTimestamp(parsed.updated_at),
      });
      seenIds.push(parsed.id);
    } catch {
      skipped += 1;
      log(`Skipped legacy credential ${parsed.id}: could not decrypt with CREDENTIAL_ENCRYPTION_KEY.`);
    }
  }
  return { staged, seenIds, skipped };
}

async function commitStagedMigration(
  vault: Vault,
  marker: MigrationMarker,
  staged: {
    providers: ProviderRow[];
    credentials: CredentialRow[];
    catalog: CatalogRow[];
    seenProviderIds: string[];
    seenCredentialIds: string[];
    seenCatalogIds: string[];
    skipped: number;
  },
  log: (line: string) => void,
): Promise<LegacyCredentialMigrationResult> {
  const providersMigrated = staged.providers.length;
  const credentialsMigrated = staged.credentials.length;
  const catalogMigrated = staged.catalog.length;
  const changed = providersMigrated > 0 || credentialsMigrated > 0 || catalogMigrated > 0;
  if (changed) {
    vault.data.providers.push(...staged.providers);
    vault.data.credentials.push(...staged.credentials);
    vault.data.catalog.push(...staged.catalog);
    await vault.save();
    log(
      `Legacy credential migration complete: ${String(providersMigrated)} provider(s), ${String(credentialsMigrated)} credential(s), ${String(catalogMigrated)} catalog entry(s) migrated.`,
    );
  }
  const nextProviderIds = [...new Set([...marker.migratedProviderIds, ...staged.seenProviderIds])];
  const nextCredentialIds = [...new Set([...marker.migratedCredentialIds, ...staged.seenCredentialIds])];
  const nextCatalogIds = [...new Set([...marker.migratedCatalogIds, ...staged.seenCatalogIds])];
  const markerChanged =
    nextProviderIds.length !== marker.migratedProviderIds.length ||
    nextCredentialIds.length !== marker.migratedCredentialIds.length ||
    nextCatalogIds.length !== marker.migratedCatalogIds.length;
  const completed = staged.skipped === 0;
  if (completed || changed || markerChanged) {
    await writeDoc(LEGACY_CREDENTIAL_MIGRATION_DOC, {
      completed,
      ...(completed ? { completedAt: new Date().toISOString() } : {}),
      migratedProviderIds: nextProviderIds,
      migratedCredentialIds: nextCredentialIds,
      migratedCatalogIds: nextCatalogIds,
    } satisfies MigrationMarker);
  }
  return { providersMigrated, credentialsMigrated, catalogMigrated, skipped: staged.skipped };
}

/** Decrypts legacy Interchange credentials using `CREDENTIAL_ENCRYPTION_KEY` and stores them in `Vault` idempotently. */
export async function migrateLegacyCredentials(
  vault: Vault,
  options: LegacyCredentialMigrationOptions = {},
): Promise<LegacyCredentialMigrationResult> {
  const log = options.log ?? defaultLog;
  const marker = await readMigrationMarker();
  if (marker.completed || !(await relationExists("public.credential"))) {
    return { providersMigrated: 0, credentialsMigrated: 0, catalogMigrated: 0, skipped: 0 };
  }

  const rawKey = options.encryptionKeyHex ?? env.CREDENTIAL_ENCRYPTION_KEY;
  if (rawKey === undefined || rawKey.trim() === "") {
    if (await legacyCredentialTableHasRows()) {
      log(
        "Warning: legacy credentials in public.credential were not migrated because CREDENTIAL_ENCRYPTION_KEY is unset. Set CREDENTIAL_ENCRYPTION_KEY to migrate them.",
      );
    }
    return { providersMigrated: 0, credentialsMigrated: 0, catalogMigrated: 0, skipped: 0 };
  }
  const trimmedKey = rawKey.trim();
  if (!HEX_KEY_PATTERN.test(trimmedKey)) {
    log("Skipping legacy credential migration: CREDENTIAL_ENCRYPTION_KEY must be 64 hexadecimal characters.");
    return { providersMigrated: 0, credentialsMigrated: 0, catalogMigrated: 0, skipped: 0 };
  }

  const keyBytes = decodeHexKey(trimmedKey);
  const expectedKeyId = await computeKeyId(keyBytes);
  const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);

  const existingProviderIds = new Set(vault.data.providers.map((row) => row.id));
  const existingCredentialIds = new Set(vault.data.credentials.map((row) => row.id));
  const existingCatalogIds = new Set(vault.data.catalog.map((row) => row.id));

  const { staged: providers, seenIds: seenProviderIds } = await stageLegacyProviders(existingProviderIds, new Set(marker.migratedProviderIds));
  const knownProviderIds = new Set([...existingProviderIds, ...providers.map((row) => row.id)]);
  const { staged: credentials, seenIds: seenCredentialIds, skipped } = await stageLegacyCredentialRows({
    vault,
    existingIds: existingCredentialIds,
    migratedIds: new Set(marker.migratedCredentialIds),
    knownProviderIds,
    cryptoKey,
    expectedKeyId,
    log,
  });
  const knownCredentialIds = new Set([...existingCredentialIds, ...credentials.map((row) => row.id)]);
  const { staged: catalog, seenIds: seenCatalogIds } = await stageLegacyCatalog(existingCatalogIds, new Set(marker.migratedCatalogIds), knownCredentialIds, log);

  return commitStagedMigration(vault, marker, { providers, credentials, catalog, seenProviderIds, seenCredentialIds, seenCatalogIds, skipped }, log);
}
