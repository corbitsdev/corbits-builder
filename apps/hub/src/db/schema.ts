import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  type AnyPgColumn,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { credential } from "@corbits-builder/credential-vault/schema";
import type { CustomModel } from "@corbits-builder/schemas/models";
import type { StoredPlan } from "@corbits-builder/schemas/plan";
import type { SettingsFields } from "@corbits-builder/schemas/settings";

export * from "@corbits-builder/artifact-store/schema";
export * from "@corbits-builder/credential-vault/schema";

// Builder's tables, all in schema `public`. Core's run state lives in schema `core`, owned by
// run-control and never read here with SQL, so a column holding a run id is a plain id: no
// foreign key reaches a run.

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

// Sign-in: better-auth's tables, with the device flow's.

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    idToken: text("id_token"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

export const deviceCode = pgTable("device_code", {
  id: text("id").primaryKey(),
  deviceCode: text("device_code").notNull().unique(),
  userCode: text("user_code").notNull().unique(),
  userId: text("user_id"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  status: text("status").notNull(),
  lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
  pollingInterval: integer("polling_interval"),
  clientId: text("client_id"),
  scope: text("scope"),
});

// Provenance belongs to the real session, not to a caller-controlled HTTP
// header: a device must not become interactive by replaying its token as a cookie.
export const deviceSession = pgTable("device_session", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => session.id, { onDelete: "cascade" }),
});

// Tenancy. A tenant is the install root, a workspace under it, or a project under a workspace;
// credentials and model connections are found along the parent chain, and every run carries its
// workspace and project as labels.

export const tenant = pgTable(
  "tenant",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<"install" | "workspace" | "project">().notNull(),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    config: jsonb("config")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ columns: [t.parentId], foreignColumns: [t.id] }).onDelete(
      "cascade",
    ),
    index("tenant_parent_idx").on(t.parentId),
    check(
      "tenant_kind_check",
      sql`${t.kind} in ('install', 'workspace', 'project')`,
    ),
    // Only the install root has no parent.
    check(
      "tenant_root_check",
      sql`(${t.kind} = 'install') = (${t.parentId} is null)`,
    ),
    uniqueIndex("tenant_one_install_idx")
      .on(t.kind)
      .where(sql`${t.kind} = 'install'`),
    // One DNS label (RFC 1035 as relaxed by RFC 1123), the grammar the workspace route accepts.
    check(
      "tenant_slug_dns_label_check",
      sql`${t.slug} ~ '^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$' and length(${t.slug}) <= 63`,
    ),
  ],
);

// A person's place in a tenant; what it may do comes from its roles.
export const membership = pgTable(
  "membership",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenant.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status")
      .$type<"active" | "suspended">()
      .notNull()
      .default("active"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("membership_tenant_user").on(t.tenantId, t.userId),
    index("membership_user_idx").on(t.userId),
    check(
      "membership_status_check",
      sql`${t.status} in ('active', 'suspended')`,
    ),
  ],
);

// A role with no tenant is shared by every tenant; a tenant's own role is named within it.
export const role = pgTable(
  "role",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").references(() => tenant.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    isSystem: boolean("is_system").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [unique("role_tenant_name").on(t.tenantId, t.name).nullsNotDistinct()],
);

export const membershipRole = pgTable(
  "membership_role",
  {
    membershipId: text("membership_id")
      .notNull()
      .references(() => membership.id, { onDelete: "cascade" }),
    roleId: text("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.membershipId, t.roleId] }),
    index("membership_role_role_idx").on(t.roleId),
  ],
);

// A role's permission on a resource pattern (`project:<id>`, `credential:*`, ...) and action.
// Evaluated over a membership's roles in the tenant and its ancestors; `deny` beats `allow`.
export const roleGrant = pgTable(
  "role_grant",
  {
    id: text("id").primaryKey(),
    roleId: text("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    action: text("action").notNull(),
    effect: text("effect").$type<"allow" | "deny">().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("role_grant_role_resource_action").on(
      t.roleId,
      t.resource,
      t.action,
    ),
    check("role_grant_effect_check", sql`${t.effect} in ('allow', 'deny')`),
  ],
);

// Invitation lifecycle is product audit data; the membership and its role are made only on
// acceptance.
export const invitation = pgTable(
  "invitation",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenant.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    roleId: text("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "cascade" }),
    // The role's grants as they stood when the invitation was made, so acceptance refuses a role
    // that changed since.
    roleSha256: text("role_sha256").notNull(),
    invitedByUserId: text("invited_by_user_id")
      .notNull()
      .references(() => user.id),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadSha256: text("payload_sha256").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedMembershipId: text("accepted_membership_id").references(
      () => membership.id,
      { onDelete: "set null" },
    ),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByUserId: text("revoked_by_user_id").references(() => user.id),
  },
  (t) => [
    unique("invitation_idempotency").on(
      t.tenantId,
      t.invitedByUserId,
      t.idempotencyKey,
    ),
    index("invitation_recipient_idx").on(t.email, t.createdAt),
    check(
      "invitation_terminal_check",
      sql`NOT (${t.acceptedAt} IS NOT NULL AND ${t.revokedAt} IS NOT NULL)`,
    ),
    check(
      "invitation_revocation_check",
      sql`(${t.revokedAt} IS NULL) = (${t.revokedByUserId} IS NULL)`,
    ),
  ],
);

// Projects.

export const project = pgTable(
  "project",
  {
    id: text("id").primaryKey(),
    // The project's own tenant, of kind `project`; it scopes the project's documents, settings and
    // runs.
    tenantId: text("tenant_id")
      .notNull()
      .unique()
      .references(() => tenant.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    status: text("status").notNull().default("active"),
    versionOfProjectId: text("version_of_project_id").references(
      (): AnyPgColumn => project.id,
      { onDelete: "set null" },
    ),
    // The person's own mark, apart from the lifecycle: a shipped project stays active and usable.
    shippedAt: timestamp("shipped_at", { withTimezone: true }),
    // The handles of the ready-made plans the project is following, each until the fact that ends
    // it holds or the coordinator leaves it.
    following: text("following").array().notNull().default([]),
    // Each project value a plugin declares, by name, as the person saved it; a value its plugin keeps
    // in the design's styles lives there instead once a design is filed.
    values: jsonb("values")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    // The saved plan; null until the coordinator or the person first saves one.
    plan: jsonb("plan").$type<StoredPlan>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("project_status_check", sql`${t.status} in ('active', 'archived')`),
  ],
);

// Each coordinator run of a project, in order. The open row (no end) is the project's one active
// coordinator; a rotation ends it and opens the next, and the conversation reads all of them.
export const projectCoordinator = pgTable(
  "project_coordinator",
  {
    runId: text("run_id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    unique("project_coordinator_project_ordinal").on(t.projectId, t.ordinal),
    uniqueIndex("project_coordinator_open_idx")
      .on(t.projectId)
      .where(sql`${t.endedAt} is null`),
  ],
);

export const outbox = pgTable(
  "outbox",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    index("outbox_project_time_id_idx").on(
      table.projectId,
      table.occurredAt,
      table.id,
    ),
  ],
);

// The first outcome of a command per actor and idempotency key: a person's mutation by its key, a
// run's hub-mutating tool call by its call id, so a call repeated after a worker crash replays the
// result instead of acting twice.
export const mutationReceipt = pgTable(
  "mutation_receipt",
  {
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenant.id, { onDelete: "cascade" }),
    actorKind: text("actor_kind").$type<"person" | "run" | "host">().notNull(),
    actorId: text("actor_id").notNull(),
    command: text("command").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    // A key reused with a different payload is refused rather than replayed.
    payloadSha256: text("payload_sha256").notNull(),
    result: jsonb("result").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({
      name: "mutation_receipt_pk",
      columns: [
        t.tenantId,
        t.actorKind,
        t.actorId,
        t.command,
        t.idempotencyKey,
      ],
    }),
    check(
      "mutation_receipt_actor_kind_check",
      sql`${t.actorKind} in ('person', 'run', 'host')`,
    ),
  ],
);

// Settings of a tenant, a project or a person, by scope key (`tenant`, `project:<id>`,
// `user:<id>`).
export const settingsRecord = pgTable(
  "settings",
  {
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenant.id, { onDelete: "cascade" }),
    scopeKey: text("scope_key").notNull(),
    projectId: text("project_id").references(() => project.id, {
      onDelete: "cascade",
    }),
    fields: jsonb("fields").$type<SettingsFields>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.scopeKey] })],
);

// One run of a plugin's check against the project as saved, or a person's skip of one. versions
// names what it read, each at the version it read, so a pass stands only while all of it is current.
export const checkRun = pgTable(
  "check_run",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenant.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    plugin: text("plugin").notNull(),
    action: text("action").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    versions: jsonb("versions")
      .$type<Record<string, string | number | boolean | null>>()
      .notNull(),
    result: text("result").$type<"pass" | "fail" | "skipped">().notNull(),
    summary: text("summary").notNull(),
    evidence: jsonb("evidence").$type<string[]>().notNull(),
    // "person:<user id>", "run:<coordinator run id>" or "hub".
    triggeredBy: text("triggered_by").notNull(),
    skippedByUserId: text("skipped_by_user_id").references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("check_run_project_idx").on(
      t.projectId,
      t.plugin,
      t.action,
      t.createdAt,
    ),
    check(
      "check_run_result_check",
      sql`${t.result} in ('pass', 'fail', 'skipped')`,
    ),
  ],
);

/**
 * A model connection: which provider kind to call, at which base URL, with which credential. A
 * project's runs bind their model through the connections visible along the tenant chain.
 */
export const modelProvider = pgTable(
  "model_provider",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    // The catalog entry's id for a shipped provider, or the custom provider's own name.
    name: text("name").notNull(),
    // The inference provider kind the connection is called with (`anthropic`, `openai-compatible`,
    // ...); validated against the catalog by the host.
    kind: text("kind").notNull(),
    baseUrl: text("base_url").notNull(),
    // Null for a keyless server.
    credentialId: text("credential_id").references(() => credential.id, {
      onDelete: "restrict",
    }),
    disabled: boolean("disabled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [unique("model_provider_tenant_name").on(t.tenantId, t.name)],
);

// A server key the hub made for a project, under the name of the ssh credential it becomes. The
// sealed private half is stored here only while the key is issued. Once a sign-in with the key has
// proved the server, the private half lives only in the credential, and this row keeps who made
// the key and which server it was proved on.
export const serverKey = pgTable(
  "server_key",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    projectId: text("project_id").notNull(),
    // The credential's name as its plugin declares it.
    name: text("name").notNull(),
    // "person", or "plugin:" and the handle of the plugin whose run asked for it.
    issuer: text("issuer").notNull(),
    stage: text("stage").$type<"issued" | "bound">().notNull(),
    publicKey: text("public_key").notNull(),
    sealedPrivateKey: text("sealed_private_key"),
    // The label the server is rented under, so a later run can find the server this key opens.
    label: text("label").notNull(),
    boundHost: text("bound_host"),
    boundPort: integer("bound_port"),
    hostKey: text("host_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    boundAt: timestamp("bound_at", { withTimezone: true }),
  },
  (t) => [
    unique("server_key_tenant_name").on(t.tenantId, t.name),
    check("server_key_stage_check", sql`${t.stage} in ('issued', 'bound')`),
    // An issued row has the private half and no server; a bound row has the server but no private
    // half.
    check(
      "server_key_stage_fields_check",
      sql`(${t.stage} = 'issued' and ${t.sealedPrivateKey} is not null and ${t.boundHost} is null and ${t.boundPort} is null and ${t.hostKey} is null and ${t.boundAt} is null) or (${t.stage} = 'bound' and ${t.sealedPrivateKey} is null and ${t.boundHost} is not null and ${t.boundPort} is not null and ${t.hostKey} is not null and ${t.boundAt} is not null)`,
    ),
  ],
);

// The client id a plugin's provider gave the hub when the hub registered for one sign-in
// credential, with the address the provider sends the person back to. It is registered once and
// kept, so every sign-in and refresh of that credential uses the same client.
export const signInClient = pgTable(
  "sign_in_client",
  {
    // The hub's callback address the client was registered with.
    redirectUri: text("redirect_uri").notNull(),
    // The credential's name as its plugin declares it.
    name: text("name").notNull(),
    clientId: text("client_id").notNull(),
    registeredAt: timestamp("registered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.redirectUri, t.name] })],
);

// A person's own endpoint: its name and models, and the model connection it runs on, which holds
// its base URL and key. Its id is what profiles bind, so it survives moving to a new connection.
export const customModelProvider = pgTable("custom_model_provider", {
  id: text("id").primaryKey(),
  modelProviderId: text("model_provider_id")
    .notNull()
    .unique()
    .references(() => modelProvider.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  models: jsonb("models").$type<CustomModel[]>().notNull(),
  // A server that takes no key; its connection has no credential.
  keyless: boolean("keyless").notNull(),
});

// Runs, by id.

// The plugin action the coordinator started a specialist run for, written before the child is
// spawned on the run id the start chose, so a repeated `execute` call finds it and starts nothing
// twice. It lists the run among the coordinator's, lets the coordinator stop it, and names what
// the run may save.
export const runAction = pgTable(
  "run_action",
  {
    runId: text("run_id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // The coordinator run whose `execute` call started it.
    parentRunId: text("parent_run_id").notNull(),
    plugin: text("plugin").notNull(),
    action: text("action").notNull(),
    // The plugin agent and role the run serves, as the manifest names them.
    agent: text("agent").notNull(),
    role: text("role").notNull(),
    // The workspace slot the run holds; one live run per slot of a project.
    slot: text("slot").notNull(),
    // The id of the plan step the run does, when execute could tell which; null when it could not.
    planStep: text("plan_step"),
    // The design concept a designer run was started for; null for any other run.
    concept: text("concept"),
    // What the action's start kept as the run's record, as the action declares it; null for none.
    record: jsonb("record"),
    createdAt: createdAt(),
  },
  (t) => [
    index("run_action_project_slot_idx").on(t.projectId, t.slot),
    index("run_action_parent_idx").on(t.parentRunId),
  ],
);

// The claim a screen answer takes before it applies its effects. Core refuses a second answer only
// after the first answer's effects ran, so this row is what keeps them from running twice. A screen
// that re-runs its call is answered in Core by a decision alone, so the person's answer is kept here
// for the conversation to show.
export const gateAnswer = pgTable(
  "gate_answer",
  {
    runId: text("run_id").notNull(),
    gateId: text("gate_id").notNull(),
    claimedByUserId: text("claimed_by_user_id")
      .notNull()
      .references(() => user.id),
    answer: jsonb("answer"),
    claimedAt: timestamp("claimed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.gateId] })],
);

// A tool approval a person answered "always": the run may call that tool without asking for the
// rest of the run.
export const toolGrant = pgTable(
  "tool_grant",
  {
    runId: text("run_id").notNull(),
    tool: text("tool").notNull(),
    grantedByUserId: text("granted_by_user_id")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.tool] })],
);

// Documents.

// The exact document versions and hashes a person approved: on a screen, by choosing a design, or
// in a project file they imported.
export const artifactApproval = pgTable(
  "artifact_approval",
  {
    artifactId: text("artifact_id").notNull(),
    version: integer("version").notNull(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenant.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    approvedByUserId: text("approved_by_user_id")
      .notNull()
      .references(() => user.id),
    kind: text("kind").notNull(),
    sha256: text("sha256").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.artifactId, t.version] }),
    index("artifact_approval_tenant_idx").on(t.tenantId, t.artifactId),
  ],
);

// Credentials.

// Each time a run's tool was handed a credential's material: which run, tool call and handle, and
// the credential it resolved to. Unique per call and handle, so a call repeated after a worker
// crash is recorded once.
export const credentialUse = pgTable(
  "credential_use",
  {
    id: text("id").primaryKey(),
    runId: text("run_id").notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    callId: text("call_id").notNull(),
    // Kept as a plain id: the record of a use outlives the credential.
    credentialId: text("credential_id").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("credential_use_call_handle").on(t.runId, t.callId, t.handle),
    index("credential_use_project_idx").on(t.projectId, t.usedAt),
  ],
);
