import { type } from "arktype";
import { and, eq, sql } from "drizzle-orm";
import { listVisibleProviders, type DB, type DBExecutor } from "@intx/db";
import { tenant } from "@intx/db/schema";
import {
  SettingsReceipt,
  SettingsSave,
  type SettingsRecord,
} from "@corbits-builder/schemas/settings";
import { ProjectId } from "@corbits-builder/schemas/project";
import {
  project,
  settingsRecord,
  mutationReceipt,
  outbox,
} from "../db/schema.ts";
import { reportAuthorization } from "../projects/authorization.ts";
import { ProjectError, projectResource } from "../projects/errors.ts";
import {
  loadSettings,
  loadSettingsAt,
  personalScopeKey,
  reduceSettings,
  settingsScopeKey,
  validateProviderOverride,
} from "./policy.ts";
import { invalidPreference } from "../config/preferences.ts";
import { invalidModelChoice } from "../config/models.ts";
import { connectedProviders } from "../projects/model-choice.ts";
import { modelDirectory } from "./custom-providers.ts";
import { digest } from "../lib/digest.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { checkPluginSave, listPluginSettings } from "./plugin-settings.ts";
import type { Actor } from "../lib/actor.ts";

const StoredReceipt = type("string.json.parse").to(SettingsReceipt);

/** A person's own settings, or a check of who may save that its caller chose. */
export type SaveAccess = { personal: true } | { allowed: () => Promise<void> };

function record<Fields extends SettingsRecord["fields"]>(
  fields: Fields,
  projectId?: string,
  personal = false,
): SettingsRecord & { fields: Fields } {
  let scope: SettingsRecord["scope"] = "tenant";
  if (projectId) scope = "project";
  if (personal) scope = "personal";
  if (!projectId) return { scope, fields };
  return { scope, projectId, fields };
}

export function createSettingsService(db: DB["db"]) {
  async function authorize(
    actor: Actor,
    projectId: string | undefined,
    action: "read" | "manage",
  ) {
    if (projectId && ProjectId(projectId) instanceof type.errors)
      throw new ProjectError(400, "invalid_project_id");
    const allowed = await reportAuthorization(db, actor);
    let resource = "sb-settings:tenant";
    if (projectId) resource = projectResource(projectId);
    if (!(await allowed(resource, action)))
      throw new ProjectError(403, "forbidden");
    return allowed;
  }
  async function projects(
    tx: DBExecutor,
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
      throw new ProjectError(404, "project_not_found");
    return rows;
  }
  // Plugin settings belong to a workspace; a project's own tenant, or the project, holds its row.
  function workspaceOnly(rows: readonly object[]) {
    if (rows.length > 0)
      throw new ProjectError(400, "plugin_settings_are_workspace_settings");
  }
  async function parse(actor: Actor, raw: unknown) {
    const input = SettingsSave(structuredClone(raw));
    if (input instanceof type.errors || Object.keys(input.fields).length === 0)
      throw new ProjectError(400, "invalid_settings_save");
    const preferences = input.fields.preferences?.value;
    const unknown = preferences && invalidPreference(preferences);
    if (unknown)
      throw new ProjectError(400, "unknown_preference", {
        preference: unknown,
      });
    const models = input.fields.models?.value;
    if (models) {
      const directory = await modelDirectory(db, actor.tenantId);
      const connected = await connectedProviders(db, directory, actor.tenantId);
      const refused = invalidModelChoice(directory, models, connected);
      if (refused)
        throw new ProjectError(400, "unknown_model_choice", {
          choice: refused,
        });
    }
    return input;
  }
  return {
    async read(actor: Actor, projectId?: string) {
      await authorize(actor, projectId, "read");
      return db.transaction(async (tx) => {
        const rows = await projects(tx, actor, projectId);
        const fields = await loadSettings(tx, actor.tenantId, projectId);
        if (projectId && fields.title.value === null)
          fields.title.value = rows[0]!.title;
        return record(fields, projectId);
      });
    },
    async plugins(actor: Actor) {
      await authorize(actor, undefined, "read");
      workspaceOnly(await projects(db, actor));
      const { plugins } = await loadSettingsAt(
        db,
        actor.tenantId,
        settingsScopeKey(),
      );
      return listPluginSettings(CATALOG.pluginSettings, plugins);
    },
    // A person's own preferences: no tenant grant decides them, and nobody else reads them.
    readPersonal(actor: Actor) {
      return loadSettingsAt(
        db,
        actor.tenantId,
        personalScopeKey(actor.principalId),
      ).then((fields) => record(fields, undefined, true));
    },
    async save(
      actor: Actor,
      projectId: string | undefined,
      raw: unknown,
      access: SaveAccess = {
        allowed: async () => {
          await authorize(actor, projectId, "manage");
        },
      },
    ): Promise<SettingsReceipt> {
      const personal = "personal" in access;
      if ("allowed" in access) await access.allowed();
      const input = await parse(actor, raw);
      if (
        personal &&
        Object.keys(input.fields).some(
          (field) => field !== "preferences" && field !== "models",
        )
      )
        throw new ProjectError(
          400,
          "personal_settings_are_preferences_and_models_only",
        );
      if (!personal && input.fields.models)
        throw new ProjectError(400, "models_are_personal_settings");
      if (!personal && !projectId && input.fields.preferences)
        throw new ProjectError(
          400,
          "preferences_are_personal_or_project_settings",
        );
      if (!projectId && input.fields.title)
        throw new ProjectError(400, "title_is_project_setting");
      let scopeKey = settingsScopeKey(projectId);
      let target = projectId ?? "tenant";
      if (personal) {
        scopeKey = personalScopeKey(actor.principalId);
        target = "personal";
      }
      const visibleProviders = (
        await listVisibleProviders(db, actor.tenantId)
      ).map(({ row }) => row.name);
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
        const command = `save_settings:${target}`;
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([actor.tenantId, actor.principalId, command, input.idempotencyKey])},0))`,
        );
        const [prior] = await tx
          .select()
          .from(mutationReceipt)
          .where(
            and(
              eq(mutationReceipt.tenantId, actor.tenantId),
              eq(mutationReceipt.actorPrincipalId, actor.principalId),
              eq(mutationReceipt.command, command),
              eq(mutationReceipt.idempotencyKey, input.idempotencyKey),
            ),
          );
        const payloadSha256 = digest(input);
        if (prior) {
          if (prior.payloadSha256 !== payloadSha256)
            throw new ProjectError(409, "idempotency_conflict");
          return StoredReceipt.assert(prior.resultBody);
        }
        const current = await loadSettingsAt(tx, actor.tenantId, scopeKey);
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
            throw new ProjectError(400, "unknown_or_duplicate_provider");
          const tenantFields = await loadSettings(tx, actor.tenantId);
          if (projectId) {
            if (
              validateProviderOverride(names, tenantFields.providerNames.value)
            )
              throw new ProjectError(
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
                  validateProviderOverride(r.fields.providerNames.value, names),
              )
            )
              throw new ProjectError(
                409,
                "tenant_policy_conflicts_with_project_override",
              );
          }
        }
        const result: SettingsReceipt = {
          record: record(reduced.fields, projectId, personal),
          savedFields: reduced.savedFields,
          conflicts: reduced.conflicts,
        };
        if (reduced.savedFields.length) {
          await tx
            .insert(settingsRecord)
            .values({
              tenantId: actor.tenantId,
              scopeKey,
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
          let scope = "tenant";
          if (projectId) scope = "project";
          for (const row of rows)
            await tx.insert(outbox).values({
              id: crypto.randomUUID(),
              projectId: row.id,
              eventType: "settings.saved",
              payload: {
                command: "save_settings",
                actorPrincipalId: actor.principalId,
                scope,
                savedFields: reduced.savedFields,
              },
            });
        }
        await tx.insert(mutationReceipt).values({
          tenantId: actor.tenantId,
          actorPrincipalId: actor.principalId,
          command,
          idempotencyKey: input.idempotencyKey,
          payloadSha256,
          resultBody: JSON.stringify(result),
        });
        return result;
      });
    },
  };
}
