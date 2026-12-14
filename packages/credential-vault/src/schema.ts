import { sql } from "drizzle-orm";
import {
  check,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

// The vault knows tenants and people only as ids: they belong to the host, so these
// tables carry no foreign key into the host's tables and the library imports none of them.

type Kind = "api-key" | "http" | "http-header" | "ssh" | "oauth";
type Status = "active" | "revoked" | "expired";

/**
 * A secret held for a tenant. The material (key, token, header, private key or OAuth tokens, with
 * the origin or address it is pinned to) is one sealed JSON value, so a reader of the table sees
 * the name, kind and status and never the secret.
 */
export const credential = pgTable(
  "credential",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    // The one person the credential belongs to; null for one the tenant holds.
    ownerUserId: text("owner_user_id"),
    // Plugin credentials are named `plugin.<handle>`, model keys `provider:<id>`; a run resolves a
    // name along the tenant chain, so a name is unique within its tenant.
    name: text("name").notNull(),
    kind: text("kind").$type<Kind>().notNull(),
    // Sealed with CREDENTIAL_ENCRYPTION_KEY and an associated datum of the row id, so a sealed value
    // copied onto another row does not open.
    sealedMaterial: text("sealed_material").notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text("status").$type<Status>().notNull().default("active"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("credential_tenant_name").on(t.tenantId, t.name),
    check(
      "credential_kind_check",
      sql`${t.kind} in ('api-key', 'http', 'http-header', 'ssh', 'oauth')`,
    ),
    check(
      "credential_status_check",
      sql`${t.status} in ('active', 'revoked', 'expired')`,
    ),
  ],
);
