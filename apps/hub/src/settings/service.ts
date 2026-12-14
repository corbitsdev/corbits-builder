import { type } from "arktype";
import { and, eq, sql } from "drizzle-orm";
import {
  SettingsReceipt,
  SettingsSave,
  type SettingsRecord,
} from "@corbits-builder/schemas/settings";
import { ProjectId } from "@corbits-builder/schemas/project";
import { authorization, tenantChainIds } from "../access/index.ts";
import type { Database, DatabaseExecutor } from "../db/index.ts";
import {
  project,
  settingsRecord,
  mutationReceipt,
  outbox,
  tenant,
} from "../db/schema.ts";
import { enabledConnections } from "../credentials/model-providers.ts";
import { RequestError } from "../http/errors.ts";
import { projectResource } from "../projects/errors.ts";
import {
  loadSettings,
  loadSettingsAt,
  providerPolicy,
  reduceSettings,
  scopeKey,
  withinTenantPolicy,
  type SettingsScope,
} from "./policy.ts";
import { invalidPreference } from "../config/preferences.ts";
import { invalidModelChoice } from "../config/models.ts";
import { connectedProviders } from "../projects/model-choice.ts";
import { modelDirectory } from "./custom-providers.ts";
import { digest } from "../lib/digest.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { checkPluginSave, listPluginSettings } from "./plugin-settings.ts";
import { actorKey, type Actor } from "../lib/actor.ts";

export type { SettingsScope } from "./policy.ts";

function record<Fields extends SettingsRecord["fields"]>(
  fields: Fields,
  scope: SettingsScope,
): SettingsRecord & { fields: Fields } {
  if (scope.kind === "project")
    return { scope: scope.kind, projectId: scope.projectId, fields };
  return { scope: scope.kind, fields };
}

const projectOf = (scope: SettingsScope) =>
  scope.kind === "project" ? scope.projectId : undefined;

/** The grant resource of the tenant's own settings. */
export const TENANT_SETTINGS = "settings:tenant";

export function createSettingsService(db: Database["db"]) {
  // A person's own preferences: no tenant grant decides them, and nobody else reads them.
  const readPersonal = async (actor: Actor) =>
    record(
      await loadSettingsAt(
        db,
        actor.tenantId,
        scopeKey({ kind: "personal" }, actor),
      ),
      { kind: "personal" },
    );
  async function authorize(
    actor: Actor,
    projectId: string | undefined,
    action: "read" | "manage",
  ) {
    if (projectId && ProjectId(projectId) instanceof type.errors)
      throw new RequestError(400, "invalid_project_id");
    const allowed = await authorization(db, actor);
    const resource = projectId ? projectResource(projectId) : TENANT_SETTINGS;
    if (!allowed(resource, action)) throw new RequestError(403, "forbidden");
  }
  async function projects(
    tx: DatabaseExecutor,
    actor: Actor,
    projectId?: string,
    lock = false,
  ) {
    const conditions = [eq(project.tenantId, actor.tenantId)];
    if (projectId) conditions.push(eq(project.id, projectId));
    const query = tx
      .select()
      .from(project)
      .where(and(...conditions))
      .orderBy(project.id);
    let rows;
    if (lock) rows = await query.for("update");
    else rows = await query;
    if (projectId && !rows.length)
      throw new RequestError(404, "project_not_found");
    return rows;
  }
  // Plugin settings belong to a workspace; a project's own tenant, or the project, holds its row.
  function workspaceOnly(rows: readonly object[]) {
    if (rows.length > 0)
      throw new RequestError(400, "plugin_settings_are_workspace_settings");
  }
  async function parse(actor: Actor, raw: unknown) {
    const input = SettingsSave(structuredClone(raw));
    if (input instanceof type.errors || Object.keys(input.fields).length === 0)
      throw new RequestError(400, "invalid_settings_save");
    const preferences = input.fields.preferences?.value;
    const unknown = preferences && invalidPreference(preferences);
    if (unknown)
      throw new RequestError(400, "unknown_preference", {
        preference: unknown,
      });
    const models = input.fields.models?.value;
    if (models) {
      const chain = await tenantChainIds(db, actor.tenantId);
      const connections = await enabledConnections(db, chain);
      const directory = await modelDirectory(db, connections);
      const connected = connectedProviders(
        directory,
        connections,
        await providerPolicy(db, chain),
      );
      const refused = invalidModelChoice(directory, models, connected);
      if (refused)
        throw new RequestError(400, "unknown_model_choice", {
          choice: refused,
        });
    }
    return input;
  }
  return {
    async read(actor: Actor, scope: SettingsScope) {
      if (scope.kind === "personal") return readPersonal(actor);
      const projectId = projectOf(scope);
      await authorize(actor, projectId, "read");
      return db.transaction(async (tx) => {
        const rows = await projects(tx, actor, projectId);
        const fields = await loadSettingsAt(
          tx,
          actor.tenantId,
          scopeKey(scope),
        );
        if (projectId && fields.title.value === null)
          fields.title.value = rows[0]!.title;
        return record(fields, scope);
      });
    },
    async plugins(actor: Actor) {
      await authorize(actor, undefined, "read");
      workspaceOnly(await projects(db, actor));
      const { plugins } = await loadSettings(db, actor.tenantId);
      return listPluginSettings(CATALOG.pluginSettings, plugins);
    },
    async save(
      actor: Actor,
      scope: SettingsScope,
      raw: unknown,
    ): Promise<SettingsReceipt> {
      const personal = scope.kind === "personal";
      const projectId = projectOf(scope);
      if (!personal) await authorize(actor, projectId, "manage");
      const input = await parse(actor, raw);
      if (
        personal &&
        Object.keys(input.fields).some(
          (field) => field !== "preferences" && field !== "models",
        )
      )
        throw new RequestError(
          400,
          "personal_settings_are_preferences_and_models_only",
        );
      if (!personal && input.fields.models)
        throw new RequestError(400, "models_are_personal_settings");
      if (!personal && !projectId && input.fields.preferences)
        throw new RequestError(
          400,
          "preferences_are_personal_or_project_settings",
        );
      if (!projectId && input.fields.title)
        throw new RequestError(400, "title_is_project_setting");
      const key = scopeKey(scope, actor);
      const visibleProviders = (
        await enabledConnections(db, await tenantChainIds(db, actor.tenantId))
      ).map(({ name }) => name);
      return db.transaction(async (tx) => {
        // Project writers share these locks. Tenant policy changes lock every
        // affected project before the tenant row, keeping admission ordered.
        let rows: Awaited<ReturnType<typeof projects>> = [];
        if (!personal) rows = await projects(tx, actor, projectId, true);
        await tx
          .select({ id: tenant.id })
          .from(tenant)
          .where(eq(tenant.id, actor.tenantId))
          .for("update");
        const command = `save_settings:${projectId ?? scope.kind}`;
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([actor.tenantId, actorKey(actor), command, input.idempotencyKey])},0))`,
        );
        const [prior] = await tx
          .select()
          .from(mutationReceipt)
          .where(
            and(
              eq(mutationReceipt.tenantId, actor.tenantId),
              eq(mutationReceipt.actorKind, actor.kind),
              eq(mutationReceipt.actorId, actor.id),
              eq(mutationReceipt.command, command),
              eq(mutationReceipt.idempotencyKey, input.idempotencyKey),
            ),
          );
        const payloadSha256 = digest(input);
        if (prior) {
          if (prior.payloadSha256 !== payloadSha256)
            throw new RequestError(409, "idempotency_conflict");
          return SettingsReceipt.assert(prior.result);
        }
        const current = await loadSettingsAt(tx, actor.tenantId, key);
        if (projectId && current.title.value === null)
          current.title.value = rows[0]!.title;
        if (input.fields.plugins) {
          workspaceOnly(rows);
          checkPluginSave(
            CATALOG.pluginSettings,
            current.plugins,
            input.fields.plugins,
          );
        }
        const reduced = reduceSettings(current, input);
        if (reduced.savedFields.includes("providerNames")) {
          const names = reduced.fields.providerNames.value;
          if (
            names?.some((name) => !visibleProviders.includes(name)) ||
            (names && new Set(names).size !== names.length)
          )
            throw new RequestError(400, "unknown_or_duplicate_provider");
          const tenantFields = await loadSettings(tx, actor.tenantId);
          if (projectId) {
            if (!withinTenantPolicy(names, tenantFields.providerNames.value))
              throw new RequestError(
                400,
                "provider_override_exceeds_tenant_policy",
              );
          } else {
            const overrides = await tx
              .select()
              .from(settingsRecord)
              .where(eq(settingsRecord.tenantId, actor.tenantId));
            if (
              overrides.some(
                (r) =>
                  r.projectId &&
                  !withinTenantPolicy(r.fields.providerNames.value, names),
              )
            )
              throw new RequestError(
                409,
                "tenant_policy_conflicts_with_project_override",
              );
          }
        }
        const result: SettingsReceipt = {
          record: record(reduced.fields, scope),
          savedFields: reduced.savedFields,
          conflicts: reduced.conflicts,
        };
        if (reduced.savedFields.length) {
          await tx
            .insert(settingsRecord)
            .values({
              tenantId: actor.tenantId,
              scopeKey: key,
              projectId: projectId ?? null,
              fields: reduced.fields,
            })
            .onConflictDoUpdate({
              target: [settingsRecord.tenantId, settingsRecord.scopeKey],
              set: { fields: reduced.fields },
            });
          if (projectId) {
            const changed: { title?: string; updatedAt: Date } = {
              updatedAt: new Date(),
            };
            if (reduced.savedFields.includes("title")) {
              const title = reduced.fields.title.value;
              if (title === null)
                throw new Error("a saved project title is never null");
              changed.title = title;
            }
            await tx
              .update(project)
              .set(changed)
              .where(eq(project.id, projectId));
          }
          for (const row of rows)
            await tx.insert(outbox).values({
              id: crypto.randomUUID(),
              projectId: row.id,
              eventType: "settings.saved",
              payload: {
                command: "save_settings",
                actor: actorKey(actor),
                scope: scope.kind,
                savedFields: reduced.savedFields,
              },
            });
        }
        await tx.insert(mutationReceipt).values({
          tenantId: actor.tenantId,
          actorKind: actor.kind,
          actorId: actor.id,
          command,
          idempotencyKey: input.idempotencyKey,
          payloadSha256,
          result,
        });
        return result;
      });
    },
  };
}
