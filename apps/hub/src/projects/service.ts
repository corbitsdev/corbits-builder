import { type } from "arktype";
import { and, eq, inArray, isNull, max, or, sql } from "drizzle-orm";
import { artifact } from "@corbits-builder/artifact-store/schema";
import {
  ProjectId,
  ProjectLifecycleReceipt,
  ProjectLifecycleStatus,
  ProjectMutation,
  ProjectMutationReceipt,
  ProjectShipReceipt,
  ProjectSummaryList,
  ProjectView,
} from "@corbits-builder/schemas/project";
import type { Database, DatabaseExecutor } from "../db/index.ts";
import {
  mutationReceipt,
  outbox,
  project,
  projectCoordinator,
  runAction,
  settingsRecord,
  tenant,
} from "../db/schema.ts";
import {
  defaultSettings,
  loadSettings,
  loadSettingsAt,
  scopeKey,
} from "../settings/policy.ts";
import { resolvePreferences } from "../config/preferences.ts";
import { frozenModelChoice, pickedModelChoice } from "../config/models.ts";
import { modelDirectory } from "../settings/custom-providers.ts";
import { digest } from "../lib/digest.ts";
import { canonicalJson } from "../lib/json.ts";
import type { HubServices } from "../services.ts";
import {
  allows,
  createChildTenant,
  resolveAccess,
  tenantChainIds,
} from "../access/index.ts";
import { enabledConnections } from "../credentials/model-providers.ts";
import type { Actor as HubActor } from "../lib/actor.ts";
import { RequestError } from "../http/errors.ts";
import { projectResource } from "./errors.ts";

/** Who asks: the signed-in person, in the tenant their request addresses. */
export type ProjectCaller = HubActor;

export type ProjectServiceDeps = {
  readonly db: Database;
  readonly access: Pick<HubServices["access"], "authorizeProject">;
  readonly coordinators: Pick<HubServices["coordinators"], "active">;
  /** The roles whose runs write the project's code; a project is building once one ran. */
  readonly codeRoles: readonly string[];
};

const SLUG_WORDS = [
  [
    "amber",
    "brisk",
    "calm",
    "deft",
    "eager",
    "fair",
    "glad",
    "keen",
    "lucid",
    "merry",
    "noble",
    "quiet",
    "rapid",
    "sunny",
    "tidy",
    "vivid",
    "witty",
    "zesty",
  ],
  [
    "acorn",
    "brook",
    "cedar",
    "dune",
    "ember",
    "fern",
    "grove",
    "harbor",
    "island",
    "juniper",
    "lagoon",
    "meadow",
    "orchard",
    "prairie",
    "ridge",
    "summit",
    "tundra",
    "willow",
  ],
  [
    "badger",
    "crane",
    "dolphin",
    "falcon",
    "gecko",
    "heron",
    "ibis",
    "koala",
    "lynx",
    "marten",
    "otter",
    "panda",
    "quail",
    "raven",
    "stork",
    "tapir",
    "walrus",
    "yak",
  ],
] as const;
const SLUG_ATTEMPTS = 3;

function threeWordSlug(): string {
  const picks = crypto.getRandomValues(new Uint32Array(SLUG_WORDS.length));
  return SLUG_WORDS.map(
    (words, index) => words[picks[index]! % words.length],
  ).join("-");
}

type StatusFilter = "active" | "archived" | "all";

// The list default is the working set; archived projects are explicit, and
// "all" is the only way to see both without two requests.
function parseStatusFilter(raw: string | undefined): StatusFilter {
  if (raw === undefined) return "active";
  if (raw === "active" || raw === "archived" || raw === "all") return raw;
  throw new RequestError(400, "invalid_status_filter");
}

const parseId = (rawId: unknown, code: string) => {
  const id = ProjectId(rawId);
  if (id instanceof type.errors) throw new RequestError(400, code);
  return id;
};

export function createProjectService(deps: ProjectServiceDeps) {
  const { db } = deps;

  // The project's own tenant, under the workspace, with the person as its owner.
  async function childTenant(
    tx: DatabaseExecutor,
    userId: string,
    name: string,
    parentId: string,
  ) {
    for (let attempt = 1; ; attempt++) {
      try {
        return (
          await createChildTenant(tx, {
            kind: "project",
            parentId,
            name,
            slug: threeWordSlug(),
            userId,
          })
        ).id;
      } catch (error) {
        if (
          attempt >= SLUG_ATTEMPTS ||
          !(error instanceof RequestError) ||
          error.code !== "tenant_slug_taken"
        )
          throw error;
      }
    }
  }

  // A project is addressed under its workspace or under its own tenant; any other is not found.
  async function load(
    tx: DatabaseExecutor,
    caller: ProjectCaller,
    id: string,
    lock?: "update",
  ) {
    const query = tx
      .select({ project })
      .from(project)
      .innerJoin(tenant, eq(tenant.id, project.tenantId))
      .where(
        and(
          eq(project.id, id),
          or(
            eq(project.tenantId, caller.tenantId),
            eq(tenant.parentId, caller.tenantId),
          ),
        ),
      );
    const [row] = await (lock ? query.for(lock, { of: project }) : query);
    if (!row) throw new RequestError(404, "project_not_found");
    return row.project;
  }

  async function authorize(
    caller: ProjectCaller,
    id: string,
    action: "read" | "write" | "manage",
  ) {
    if (!(await deps.access.authorizeProject(caller.id, id, action)))
      throw new RequestError(403, "forbidden");
  }

  const event = (
    tx: DatabaseExecutor,
    caller: ProjectCaller,
    projectId: string,
    eventType: string,
    extra: Record<string, unknown> = {},
  ) =>
    tx.insert(outbox).values({
      id: crypto.randomUUID(),
      projectId,
      eventType,
      payload: { schemaVersion: 1, actorUserId: caller.id, ...extra },
    });

  const service = {
    async read(caller: ProjectCaller, rawId: unknown) {
      const id = parseId(rawId, "invalid_project_id");
      const row = await load(db.db, caller, id);
      await authorize(caller, id, "read");
      // Lineage is read, never inherited: a version names its source only.
      const [source] = row.versionOfProjectId
        ? await db.db
            .select({ id: project.id, title: project.title })
            .from(project)
            .where(eq(project.id, row.versionOfProjectId))
        : [];
      const coordinator = await deps.coordinators.active(id);
      return ProjectView.assert({
        projectId: id,
        tenantId: row.tenantId,
        title: row.title,
        status: row.status,
        coordinatorRunId: coordinator?.runId ?? null,
        ...(source
          ? { versionOf: { projectId: source.id, title: source.title } }
          : {}),
      });
    },

    // The workspace's projects the person may read; others are absent, never redacted.
    async list(caller: ProjectCaller, rawStatus: string | undefined) {
      const status = parseStatusFilter(rawStatus);
      const runs = db.db
        .select({
          projectId: runAction.projectId,
          coderRan:
            deps.codeRoles.length === 0
              ? sql<boolean>`false`.as("coder_ran")
              : sql<boolean>`bool_or(${inArray(runAction.role, [...deps.codeRoles])})`.as(
                  "coder_ran",
                ),
          lastRunAt: max(runAction.createdAt).as("last_run_at"),
        })
        .from(runAction)
        .groupBy(runAction.projectId)
        .as("runs");
      const coordinators = db.db
        .select({
          projectId: projectCoordinator.projectId,
          lastCoordinatorAt:
            sql`max(greatest(${projectCoordinator.startedAt}, ${projectCoordinator.endedAt}))`.as(
              "last_coordinator_at",
            ),
        })
        .from(projectCoordinator)
        .groupBy(projectCoordinator.projectId)
        .as("coordinators");
      const lastActivityAt =
        sql`greatest(${project.updatedAt}, ${runs.lastRunAt}, ${coordinators.lastCoordinatorAt}, (select max(${artifact.updatedAt}) from ${artifact} where ${artifact.tenantId} = ${project.tenantId} and ${artifact.archivedAt} is null))`.mapWith(
          project.updatedAt,
        );
      const rows = await db.db
        .select({
          project,
          coderRan: runs.coderRan,
          lastActivityAt,
        })
        .from(project)
        .innerJoin(tenant, eq(tenant.id, project.tenantId))
        .leftJoin(runs, eq(runs.projectId, project.id))
        .leftJoin(coordinators, eq(coordinators.projectId, project.id))
        .where(
          and(
            eq(tenant.parentId, caller.tenantId),
            status === "all" ? undefined : eq(project.status, status),
          ),
        )
        .orderBy(project.createdAt, project.id);
      const open = await db.db
        .select({
          projectId: projectCoordinator.projectId,
          runId: projectCoordinator.runId,
        })
        .from(projectCoordinator)
        .where(isNull(projectCoordinator.endedAt));
      const active = new Map(open.map((row) => [row.projectId, row.runId]));
      const projects = [];
      for (const row of rows) {
        if (
          !(await deps.access.authorizeProject(
            caller.id,
            row.project.id,
            "read",
          ))
        )
          continue;
        projects.push({
          projectId: row.project.id,
          tenantId: row.project.tenantId,
          title: row.project.title,
          status: ProjectLifecycleStatus.assert(row.project.status),
          stage: row.project.shippedAt
            ? "shipped"
            : row.coderRan
              ? "building"
              : "idea",
          shippedAt: row.project.shippedAt?.toISOString() ?? null,
          coordinatorRunId: active.get(row.project.id) ?? null,
          createdAt: row.project.createdAt.toISOString(),
          updatedAt: row.project.updatedAt.toISOString(),
          lastActivityAt: row.lastActivityAt.toISOString(),
        });
      }
      return ProjectSummaryList.assert({ projects });
    },

    async lifecycle(
      caller: ProjectCaller,
      rawId: unknown,
      target: "archived" | "active",
    ) {
      const id = parseId(rawId, "invalid_project_id");
      await load(db.db, caller, id);
      await authorize(caller, id, "manage");
      return db.transaction(async (tx) => {
        const row = await load(tx, caller, id, "update");
        if (row.status !== target) {
          await tx
            .update(project)
            .set({ status: target, updatedAt: new Date() })
            .where(eq(project.id, id));
          await event(
            tx,
            caller,
            id,
            target === "archived" ? "project.archived" : "project.restored",
          );
        }
        return ProjectLifecycleReceipt.assert({
          ok: true,
          projectId: id,
          status: target,
        });
      });
    },

    // Shipped is the person's mark only: the project stays active, so nothing it allows changes.
    async ship(caller: ProjectCaller, rawId: unknown, shipped: boolean) {
      const id = parseId(rawId, "invalid_project_id");
      await load(db.db, caller, id);
      await authorize(caller, id, "manage");
      return db.transaction(async (tx) => {
        const row = await load(tx, caller, id, "update");
        if (row.status !== "active")
          throw new RequestError(409, "project_archived");
        let shippedAt = row.shippedAt;
        if ((shippedAt !== null) !== shipped) {
          const now = new Date();
          shippedAt = shipped ? now : null;
          await tx
            .update(project)
            .set({ shippedAt, updatedAt: now })
            .where(eq(project.id, id));
          await event(
            tx,
            caller,
            id,
            shipped ? "project.shipped" : "project.reopened",
          );
        }
        return ProjectShipReceipt.assert({
          ok: true,
          projectId: id,
          shippedAt: shippedAt?.toISOString() ?? null,
        });
      });
    },
  };

  /**
   * Applies a project mutation once per person and idempotency key; a repeat answers the first
   * receipt byte for byte. A new project, or a version of one, is a child tenant of the workspace
   * made with its row, its settings and its receipt in one transaction.
   */
  async function mutateProject(
    caller: ProjectCaller,
    rawId: unknown,
    input: unknown,
  ): Promise<{
    body: string;
    projectId: string;
    created: boolean;
    opening?: string;
  }> {
    const id = ProjectId(rawId);
    const mutation = ProjectMutation(input);
    if (id instanceof type.errors)
      throw new RequestError(400, "invalid_project_mutation");
    if (mutation instanceof type.errors)
      throw new RequestError(400, "invalid_project_mutation", {
        issues: mutation,
      });
    if (
      mutation.command === "version_project" &&
      mutation.payload.sourceProjectId !== id
    )
      throw new RequestError(400, "source_project_mismatch");
    // A project made, or a replay of its receipt, which starts its coordinator again.
    const created = mutation.command !== "rename_project";
    // The receipt scope excludes the project id, so the digest binds it.
    const payloadSha256 = digest({ projectId: id, payload: mutation.payload });
    const scope = and(
      eq(mutationReceipt.tenantId, caller.tenantId),
      eq(mutationReceipt.actorKind, "person"),
      eq(mutationReceipt.actorId, caller.id),
      eq(mutationReceipt.command, mutation.command),
      eq(mutationReceipt.idempotencyKey, mutation.idempotencyKey),
    );
    const replay = (row: { result: unknown; payloadSha256: string }) => {
      if (row.payloadSha256 !== payloadSha256)
        throw new RequestError(409, "idempotency_key_reuse");
      const receipt = ProjectMutationReceipt.assert(row.result);
      return {
        body: JSON.stringify(row.result),
        projectId: receipt.projectId,
        created,
      };
    };
    const record = async (tx: DatabaseExecutor, projectId: string) => {
      await tx.insert(mutationReceipt).values({
        tenantId: caller.tenantId,
        actorKind: "person",
        actorId: caller.id,
        command: mutation.command,
        idempotencyKey: mutation.idempotencyKey,
        payloadSha256,
        result: ProjectMutationReceipt.assert({
          ok: true,
          mutationId: mutation.mutationId,
          projectId,
        }),
      });
      // Read back, so the first answer is the same bytes as every replay.
      const [stored] = await tx.select().from(mutationReceipt).where(scope);
      return replay(stored!);
    };
    const [prior] = await db.db.select().from(mutationReceipt).where(scope);
    if (prior) return replay(prior);

    if (mutation.command === "rename_project") {
      await load(db.db, caller, id);
      await authorize(caller, id, "manage");
      return db.transaction(async (tx) => {
        const row = await load(tx, caller, id, "update");
        if (row.status !== "active")
          throw new RequestError(409, "project_archived");
        await tx
          .update(project)
          .set({ title: mutation.payload.title, updatedAt: new Date() })
          .where(eq(project.id, id));
        await event(tx, caller, id, "project.updated", {
          mutationId: mutation.mutationId,
        });
        return record(tx, id);
      });
    }

    let workspaceId: string;
    let createdId: string;
    let source: { id: string; tenantId: string } | undefined;
    if (mutation.command === "create_project") {
      const [addressed] = await db.db
        .select({ kind: tenant.kind })
        .from(tenant)
        .where(eq(tenant.id, caller.tenantId));
      if (addressed?.kind !== "workspace")
        throw new RequestError(409, "project_workspace_missing");
      const access = await resolveAccess(db.db, caller.tenantId, caller.id);
      if (
        access.kind !== "ok" ||
        !allows(access.grants, projectResource(id), "create")
      )
        throw new RequestError(403, "forbidden");
      const [taken] = await db.db
        .select({ id: project.id })
        .from(project)
        .where(eq(project.id, id));
      if (taken) throw new RequestError(409, "project_already_exists");
      workspaceId = caller.tenantId;
      createdId = id;
    } else {
      const row = await load(db.db, caller, id);
      await authorize(caller, id, "manage");
      if (row.status !== "active")
        throw new RequestError(409, "project_archived");
      const [owner] = await db.db
        .select({ parentId: tenant.parentId })
        .from(tenant)
        .where(eq(tenant.id, row.tenantId));
      if (!owner?.parentId)
        throw new RequestError(409, "project_workspace_missing");
      workspaceId = owner.parentId;
      createdId = `v-${crypto.randomUUID().replaceAll("-", "")}`;
      source = { id, tenantId: row.tenantId };
    }
    const directory = await modelDirectory(
      db.db,
      await enabledConnections(db.db, await tenantChainIds(db.db, workspaceId)),
    );
    const result = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${canonicalJson([caller.tenantId, caller.id, mutation.command, mutation.idempotencyKey])}, 0))`,
      );
      const [raced] = await tx.select().from(mutationReceipt).where(scope);
      if (raced) return { ...replay(raced), committed: false };
      const tenantId = await childTenant(
        tx,
        caller.id,
        mutation.payload.title,
        workspaceId,
      );
      const inserted = await tx
        .insert(project)
        .values({
          id: createdId,
          tenantId,
          title: mutation.payload.title,
          versionOfProjectId: source?.id ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: project.id });
      if (inserted.length !== 1)
        throw new RequestError(409, "project_already_exists");
      // The project starts with its creator's preferences and model profile (a version, with its
      // source's), so a later change in Settings never alters how a running project is driven.
      // Without a profile this server can run, the coordinator's start resolves one
      // (model-choice.ts).
      const { preferences, models } = source
        ? await loadSettings(tx, source.tenantId, source.id)
        : await loadSettingsAt(
            tx,
            workspaceId,
            scopeKey({ kind: "personal" }, caller),
          );
      const picked =
        mutation.command === "create_project"
          ? mutation.payload.profile
          : undefined;
      const choice = picked
        ? pickedModelChoice(models.value, picked)
        : models.value;
      if (picked && !choice)
        throw new RequestError(400, "model_profile_unknown", {
          profile: picked,
        });
      await tx.insert(settingsRecord).values({
        tenantId,
        scopeKey: scopeKey({ kind: "project", projectId: createdId }),
        projectId: createdId,
        fields: {
          ...defaultSettings(),
          preferences: {
            value: resolvePreferences(preferences.value),
            version: 1,
          },
          models: { value: frozenModelChoice(directory, choice), version: 1 },
        },
      });
      await event(tx, caller, createdId, "project.created", {
        mutationId: mutation.mutationId,
        ...(source ? { sourceProjectId: source.id } : {}),
      });
      return { ...(await record(tx, createdId)), committed: true };
    });
    // Only the request that committed the project carries its opening idea on, so a replayed
    // receipt never sends it twice.
    const opening =
      result.committed && mutation.command === "create_project"
        ? mutation.payload.problemStatement
        : undefined;
    return {
      body: result.body,
      projectId: result.projectId,
      created,
      ...(opening === undefined ? {} : { opening }),
    };
  }

  return { ...service, mutate: mutateProject };
}

export type ProjectService = ReturnType<typeof createProjectService>;
