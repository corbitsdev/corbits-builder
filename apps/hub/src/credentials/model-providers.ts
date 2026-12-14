/**
 * Model connections: which provider kind a tenant calls, at which base URL, with which of its
 * credentials. A project's runs see the connections of every tenant up its chain, the nearest
 * first, and a connection shadows one of the same name further up.
 */
import { and, eq, inArray } from "drizzle-orm";
import type {
  StoredCredential,
  Vault,
} from "@corbits-builder/credential-vault";
import { OAUTH_PROVIDER_METADATA_KEY } from "@corbits-builder/credential-vault/oauth";
import {
  MODEL_PROVIDERS,
  providerOfRow,
  type ModelDirectory,
} from "../config/models.ts";
import type { Database, DatabaseExecutor } from "../db/index.ts";
import { credential, modelProvider } from "../db/schema.ts";
import { RequestError } from "../http/errors.ts";
import { newId } from "../lib/id.ts";
import { PG_UNIQUE_VIOLATION, pgErrorCode } from "../lib/postgres.ts";
import { isModelKind, ORIGIN_KEY } from "./providers.ts";

export type ModelConnection = {
  readonly id: string;
  readonly tenantId: string;
  readonly name: string;
  /** The provider kind it is called with. */
  readonly plugin: string;
  readonly baseURL: string;
  readonly credentialId: string | null;
  readonly disabled: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
};

type Row = typeof modelProvider.$inferSelect;

const connection = (row: Row): ModelConnection => ({
  id: row.id,
  tenantId: row.tenantId,
  name: row.name,
  plugin: row.kind,
  baseURL: row.baseUrl,
  credentialId: row.credentialId,
  disabled: row.disabled,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/** The connection as the catalog routes answer it. */
export const connectionResponse = (row: ModelConnection) => ({
  id: row.id,
  tenantId: row.tenantId,
  name: row.name,
  plugin: row.plugin,
  baseURL: row.baseURL,
  credentialId: row.credentialId,
  disabled: row.disabled,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/**
 * Every connection the chain's first tenant sees, nearest tenant first and the oldest first within
 * a tenant, disabled ones included: what the catalog lists for a person to manage.
 */
export async function visibleConnections(
  db: DatabaseExecutor,
  chain: readonly string[],
): Promise<ModelConnection[]> {
  if (chain.length === 0) return [];
  const rows = await db
    .select()
    .from(modelProvider)
    .where(inArray(modelProvider.tenantId, [...chain]));
  const seen = new Set<string>();
  const visible: ModelConnection[] = [];
  for (const tenantId of chain)
    for (const row of rows
      .filter((each) => each.tenantId === tenantId)
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      )) {
      if (seen.has(row.name)) continue;
      seen.add(row.name);
      visible.push(connection(row));
    }
  return visible;
}

/** An enabled connection, with whether the credential it runs on is active. */
export type EnabledConnection = ModelConnection & {
  readonly credentialActive: boolean;
};

/**
 * The connections the chain's first tenant sees that are enabled: what runs bind, settings list
 * and policies name. A disabled connection still shadows one of its name further up, so disabling
 * a project's connection does not fall through to the workspace's.
 */
export async function enabledConnections(
  db: DatabaseExecutor,
  chain: readonly string[],
): Promise<EnabledConnection[]> {
  const enabled = (await visibleConnections(db, chain)).filter(
    (row) => !row.disabled,
  );
  const ids = enabled.flatMap((row) =>
    row.credentialId === null ? [] : [row.credentialId],
  );
  const active =
    ids.length === 0
      ? new Set<string>()
      : new Set(
          (
            await db
              .select({ id: credential.id })
              .from(credential)
              .where(
                and(
                  inArray(credential.id, ids),
                  eq(credential.status, "active"),
                ),
              )
          ).map((row) => row.id),
        );
  return enabled.map((row) => ({
    ...row,
    credentialActive: row.credentialId !== null && active.has(row.credentialId),
  }));
}

/**
 * A connection a run can call: one whose credential is active, or a custom server that takes no
 * key. A revoked or expired key leaves the provider to another connection, or to none.
 */
export function callable(
  directory: ModelDirectory,
  row: EnabledConnection,
): boolean {
  if (row.credentialId !== null) return row.credentialActive;
  const entry = providerOfRow(directory, row);
  return entry?.kind === "custom" && entry.keyless;
}

/**
 * The only origin a credential's key may be sent to: the one recorded when it was saved, or for a
 * model login the endpoint its tokens are issued for. A credential with neither reaches nowhere.
 */
export function pinnedOrigin(
  stored: Pick<StoredCredential, "kind" | "metadata">,
): string | undefined {
  const recorded = stored.metadata[ORIGIN_KEY];
  if (typeof recorded === "string") return new URL(recorded).origin;
  const login = stored.metadata[OAUTH_PROVIDER_METADATA_KEY];
  const entry = MODEL_PROVIDERS.find(
    (each) => each.kind === "login" && each.plugin === login,
  );
  return stored.kind === "oauth" && entry
    ? new URL(entry.baseURL).origin
    : undefined;
}

/** Refuses sending the credential's key to `baseURL` unless its origin is the pinned one. */
export function assertReaches(
  stored: Pick<StoredCredential, "kind" | "metadata">,
  baseURL: string,
): void {
  const pinned = pinnedOrigin(stored);
  if (pinned === undefined || pinned !== new URL(baseURL).origin)
    throw new RequestError(400, "credential_origin_mismatch");
}

/** A connection the tenant owns itself; a parent's is not found. */
export async function ownConnection(
  db: DatabaseExecutor,
  tenantId: string,
  id: string,
): Promise<ModelConnection> {
  const [row] = await db
    .select()
    .from(modelProvider)
    .where(and(eq(modelProvider.id, id), eq(modelProvider.tenantId, tenantId)));
  if (!row) throw new RequestError(404, "model_provider_not_found");
  return connection(row);
}

function checkedBaseURL(baseURL: string): string {
  let url: URL;
  try {
    url = new URL(baseURL);
  } catch {
    throw new RequestError(400, "invalid_base_url");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new RequestError(400, "invalid_base_url");
  return baseURL;
}

/**
 * A connection may run on a credential the tenant chain holds for the tenant as a whole, never on
 * one person's: everyone whose runs bind the connection would be spending that person's key. And
 * the key goes only to the origin it was saved for, so a project cannot point an inherited key,
 * the server's own included, at an address it chose.
 */
async function checkedCredential(
  vault: Vault,
  chain: readonly string[],
  credentialId: string,
  baseURL: string,
) {
  const stored = await vault.get(credentialId);
  if (!stored || !chain.includes(stored.tenantId))
    throw new RequestError(404, "credential_not_found");
  if (stored.ownerUserId !== null)
    throw new RequestError(400, "credential_not_tenant_owned");
  assertReaches(stored, baseURL);
}

const isNameTaken = (error: unknown) =>
  pgErrorCode(error) === PG_UNIQUE_VIOLATION;

export type ConnectionInput = {
  readonly name: string;
  readonly plugin: string;
  readonly baseURL: string;
  readonly credentialId?: string | null;
};

export async function createConnection(
  db: Database["db"],
  vault: Vault,
  chain: readonly string[],
  input: ConnectionInput,
): Promise<ModelConnection> {
  const [tenantId] = chain;
  if (tenantId === undefined) throw new RequestError(404, "tenant_not_found");
  if (!isModelKind(input.plugin))
    throw new RequestError(400, "model_provider_kind_unknown");
  if (input.name.trim().length === 0)
    throw new RequestError(400, "invalid_model_provider");
  const credentialId = input.credentialId ?? null;
  const baseUrl = checkedBaseURL(input.baseURL);
  if (credentialId !== null)
    await checkedCredential(vault, chain, credentialId, baseUrl);
  try {
    const [row] = await db
      .insert(modelProvider)
      .values({
        id: newId("mpr"),
        tenantId,
        name: input.name,
        kind: input.plugin,
        baseUrl,
        credentialId,
      })
      .returning();
    return connection(row!);
  } catch (error) {
    if (isNameTaken(error))
      throw new RequestError(409, "model_provider_name_taken");
    throw error;
  }
}

export async function updateConnection(
  db: Database["db"],
  vault: Vault,
  chain: readonly string[],
  id: string,
  change: {
    readonly name?: string;
    readonly baseURL?: string;
    readonly credentialId?: string | null;
    readonly disabled?: boolean;
  },
): Promise<ModelConnection> {
  const [tenantId] = chain;
  if (tenantId === undefined) throw new RequestError(404, "tenant_not_found");
  const current = await ownConnection(db, tenantId, id);
  const baseUrl =
    change.baseURL === undefined
      ? current.baseURL
      : checkedBaseURL(change.baseURL);
  const credentialId =
    change.credentialId === undefined
      ? current.credentialId
      : change.credentialId;
  if (credentialId !== null)
    await checkedCredential(vault, chain, credentialId, baseUrl);
  try {
    const [row] = await db
      .update(modelProvider)
      .set({
        ...(change.name === undefined ? {} : { name: change.name }),
        ...(change.baseURL === undefined ? {} : { baseUrl }),
        ...(change.credentialId === undefined
          ? {}
          : { credentialId: change.credentialId }),
        ...(change.disabled === undefined ? {} : { disabled: change.disabled }),
        updatedAt: new Date(),
      })
      .where(eq(modelProvider.id, id))
      .returning();
    return connection(row!);
  } catch (error) {
    if (isNameTaken(error))
      throw new RequestError(409, "model_provider_name_taken");
    throw error;
  }
}

export async function removeConnection(
  db: DatabaseExecutor,
  tenantId: string,
  id: string,
): Promise<void> {
  await ownConnection(db, tenantId, id);
  await db.delete(modelProvider).where(eq(modelProvider.id, id));
}

/** Whether a model connection runs on the credential, which then cannot be deleted. */
export async function credentialInUse(
  db: DatabaseExecutor,
  credentialId: string,
): Promise<boolean> {
  const [used] = await db
    .select({ id: modelProvider.id })
    .from(modelProvider)
    .where(eq(modelProvider.credentialId, credentialId))
    .limit(1);
  return used !== undefined;
}
