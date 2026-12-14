import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import type {
  CredentialCipher,
  CredentialMaterial,
  StoredCredential,
  Vault,
  VaultDb,
} from "./types.ts";
import {
  checkedMaterial,
  materialExpiresAt,
  parseMaterial,
  serializeMaterial,
} from "./material.ts";
import { credential } from "./schema.ts";

/** Another credential of the tenant already has the name. */
export class CredentialNameTakenError extends Error {
  readonly tenantId: string;
  readonly credentialName: string;
  constructor(tenantId: string, name: string) {
    super(`The tenant already has a credential named ${name}`);
    this.name = "CredentialNameTakenError";
    this.tenantId = tenantId;
    this.credentialName = name;
  }
}

/** No credential has the id. */
export class CredentialNotFoundError extends Error {
  readonly credentialId: string;
  constructor(id: string) {
    super(`No credential has the id ${id}`);
    this.name = "CredentialNotFoundError";
    this.credentialId = id;
  }
}

const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;

// Binds a sealed value to its row and column, so a value copied onto another row does not open.
const aad = (id: string) =>
  JSON.stringify(["credential", id, "sealed_material"]);

export const sealMaterial = (
  cipher: CredentialCipher,
  id: string,
  material: CredentialMaterial,
) => cipher.encrypt(serializeMaterial(material), aad(id));

export const openMaterial = async (
  cipher: CredentialCipher,
  id: string,
  sealed: string,
) => parseMaterial(await cipher.decrypt(sealed, aad(id)));

export type CredentialRow = typeof credential.$inferSelect;

export const storedCredential = (row: CredentialRow): StoredCredential => ({
  id: row.id,
  tenantId: row.tenantId,
  ownerUserId: row.ownerUserId,
  name: row.name,
  kind: row.kind,
  metadata: row.metadata,
  status: row.status,
  expiresAt: row.expiresAt,
  createdAt: row.createdAt,
});

function isNameConflict(error: unknown): boolean {
  // Drizzle wraps the driver's error as its cause.
  for (
    let current: unknown = error;
    current instanceof Error;
    current = current.cause
  ) {
    if (
      "code" in current &&
      current.code === "23505" &&
      "constraint_name" in current &&
      current.constraint_name === "credential_tenant_name"
    )
      return true;
  }
  return false;
}

export function createVault(options: {
  db: VaultDb;
  cipher: CredentialCipher;
}): Vault {
  const { db, cipher } = options;

  async function row(id: string): Promise<CredentialRow | undefined> {
    const [found] = await db
      .select()
      .from(credential)
      .where(eq(credential.id, id))
      .limit(1);
    return found;
  }

  async function update(
    id: string,
    change: Partial<Pick<CredentialRow, "metadata" | "status">>,
  ): Promise<void> {
    const updated = await db
      .update(credential)
      .set({ ...change, updatedAt: new Date() })
      .where(eq(credential.id, id))
      .returning({ id: credential.id });
    if (updated.length === 0) throw new CredentialNotFoundError(id);
  }

  const vault: Vault = {
    async put(input) {
      const material = checkedMaterial(input.material);
      // Time-ordered, so listing by id lists in the order credentials were made.
      const id = Bun.randomUUIDv7();
      const now = new Date();
      let inserted: CredentialRow | undefined;
      try {
        [inserted] = await db
          .insert(credential)
          .values({
            id,
            tenantId: input.tenantId,
            ownerUserId: input.ownerUserId ?? null,
            name: input.name,
            kind: material.kind,
            sealedMaterial: await sealMaterial(cipher, id, material),
            metadata: input.metadata ?? {},
            status: "active",
            expiresAt: materialExpiresAt(material),
            createdAt: now,
            updatedAt: now,
          })
          .returning();
      } catch (error) {
        if (isNameConflict(error))
          throw new CredentialNameTakenError(input.tenantId, input.name);
        throw error;
      }
      if (inserted === undefined)
        throw new Error("The credential was not saved");
      return storedCredential(inserted);
    },

    async get(id) {
      const found = await row(id);
      return found === undefined ? undefined : storedCredential(found);
    },

    async named(tenantId, name) {
      const [found] = await db
        .select()
        .from(credential)
        .where(
          and(eq(credential.tenantId, tenantId), eq(credential.name, name)),
        )
        .limit(1);
      return found === undefined ? undefined : storedCredential(found);
    },

    async list(tenantId, page) {
      const limit = Math.min(
        Math.max(Math.trunc(page.limit ?? DEFAULT_PAGE), 1),
        MAX_PAGE,
      );
      const rows = await db
        .select()
        .from(credential)
        .where(
          and(
            eq(credential.tenantId, tenantId),
            page.cursor === undefined
              ? undefined
              : gt(credential.id, page.cursor),
          ),
        )
        .orderBy(asc(credential.id))
        .limit(limit + 1);
      const data = rows.slice(0, limit).map(storedCredential);
      return {
        data,
        nextCursor: rows.length > limit ? (data.at(-1)?.id ?? null) : null,
      };
    },

    async remove(id) {
      await db.delete(credential).where(eq(credential.id, id));
    },

    async resolve(tenantChain, name) {
      if (tenantChain.length === 0) return undefined;
      // A revoked or expired credential does not stand in the way of one further up the chain.
      const rows = await db
        .select()
        .from(credential)
        .where(
          and(
            inArray(credential.tenantId, [...tenantChain]),
            eq(credential.name, name),
            eq(credential.status, "active"),
          ),
        );
      for (const tenantId of tenantChain) {
        const found = rows.find((each) => each.tenantId === tenantId);
        if (found !== undefined) return storedCredential(found);
      }
      return undefined;
    },

    async material(id) {
      const found = await row(id);
      if (found === undefined) throw new CredentialNotFoundError(id);
      return openMaterial(cipher, id, found.sealedMaterial);
    },

    async replaceMaterial(id, input) {
      const material = checkedMaterial(input);
      const updated = await db
        .update(credential)
        .set({
          kind: material.kind,
          sealedMaterial: await sealMaterial(cipher, id, material),
          expiresAt: materialExpiresAt(material),
          // New material is a fresh start for a credential that had expired; a revoked one stays
          // revoked.
          status: sql<
            StoredCredential["status"]
          >`case when ${credential.status} = 'expired' then 'active' else ${credential.status} end`,
          updatedAt: new Date(),
        })
        .where(eq(credential.id, id))
        .returning({ id: credential.id });
      if (updated.length === 0) throw new CredentialNotFoundError(id);
    },

    async setMetadata(id, metadata) {
      await update(id, { metadata });
    },

    async setStatus(id, status) {
      await update(id, { status });
    },
  };

  return vault;
}
