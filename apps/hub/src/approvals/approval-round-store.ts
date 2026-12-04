import { and, desc, eq } from "drizzle-orm";
import { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  getArtifact,
  getArtifactVersion,
  listArtifacts,
  listArtifactVersions,
  type ArtifactDb,
} from "@corbits/artifacts";
import type { DB } from "@intx/db";
import { principal, tenant } from "@intx/db/schema";
import type { PluginSettingsValue } from "@corbits-builder/schemas/plugin-settings";
import {
  ExpiryPreset,
  TriageItem,
  WORKSPACE_REVIEWERS_SETTING,
  WorkspaceReviewer,
} from "@corbits-builder/schemas/approval-round";
import {
  approvalRound,
  artifactImportApproval,
  project,
} from "../db/schema.ts";
import { activeCoordinator } from "../auth/coordinator-registry.ts";
import { CATALOG, reviewScreens } from "../plugins/catalog.ts";
import { authorizeProject } from "../projects/authorization.ts";
import { ProjectError } from "../projects/errors.ts";
import {
  loadSettingsAt,
  savedPlugin,
  settingsScopeKey,
} from "../settings/policy.ts";
import type { createSettingsService } from "../settings/service.ts";
import {
  APPROVAL_PACKAGE_KIND,
  EXCLUDED_PACKAGE_SOURCE_KINDS,
  parseApprovalPackageBundle,
  type PackageDocument,
} from "./approval-package.ts";
import {
  StoredReviewer,
  type ApprovalRoundStore,
  type StoredApprovalRound,
} from "./approval-rounds.ts";

const StoredReviewers = StoredReviewer.array();
const StoredTriageItems = TriageItem.array();
const WorkspaceReviewers = WorkspaceReviewer.array();

// The plugin whose screens take reviews keeps the reviewers; with none installed, there are none.
const reviewersOwner = () => reviewScreens(CATALOG)[0]?.plugin;

function setOptionalText(
  reviewer: WorkspaceReviewer,
  field: "email" | "goal",
  value: string | undefined,
): void {
  if (value === undefined) return;
  const text = value.trim();
  if (text !== "") reviewer[field] = text;
}

function toStoredRound(
  row: typeof approvalRound.$inferSelect,
): StoredApprovalRound {
  return {
    roundId: row.id,
    tenantId: row.tenantId,
    projectId: row.projectId,
    artifactId: row.artifactId,
    packageVersion: row.packageVersion,
    packageSha256: row.packageSha256,
    startedBy: row.startedBy,
    expiry: ExpiryPreset.assert(row.expiryPreset),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    settledAt: row.settledAt,
    reviewers: StoredReviewers.assert(row.reviewers),
    triage: StoredTriageItems.assert(row.triage),
  };
}

function roundIs(tenantId: string, projectId: string, roundId: string) {
  return and(
    eq(approvalRound.id, roundId),
    eq(approvalRound.tenantId, tenantId),
    eq(approvalRound.projectId, projectId),
  );
}

function pickRoundChanges(round: StoredApprovalRound) {
  return {
    settledAt: round.settledAt,
    reviewers: round.reviewers,
    triage: round.triage,
  };
}

export function createPgApprovalRoundStore(
  rawDB: DB["db"],
  settings: Pick<ReturnType<typeof createSettingsService>, "save">,
): ApprovalRoundStore {
  if (!(rawDB instanceof PostgresJsDatabase)) {
    throw new Error("Approval rounds require postgres-js");
  }
  const db: ArtifactDb = rawDB;

  async function resolveWorkspaceTenantId(tenantId: string): Promise<string> {
    const [row] = await rawDB
      .select({ parentId: tenant.parentId })
      .from(tenant)
      .where(eq(tenant.id, tenantId));
    if (row === undefined || row.parentId === null) {
      return tenantId;
    }
    return row.parentId;
  }

  // The reviewers saved in the owner plugin's workspace settings; a value they no longer fit is a bug.
  function reviewersIn(value: PluginSettingsValue | null): WorkspaceReviewer[] {
    if (value === null || !Object.hasOwn(value, WORKSPACE_REVIEWERS_SETTING))
      return [];
    return WorkspaceReviewers.assert(value[WORKSPACE_REVIEWERS_SETTING]);
  }

  return {
    async authorize(actor, projectId, action, requirePerson = false) {
      await authorizeProject(rawDB, actor, projectId, action);
      if (!requirePerson) return;
      const [caller] = await rawDB
        .select({ kind: principal.kind })
        .from(principal)
        .where(eq(principal.id, actor.principalId));
      if (caller?.kind !== "user") {
        throw new ProjectError(403, "approval_round_person_only");
      }
    },

    async readPackage(actor, projectId, version) {
      const [projectRow] = await rawDB
        .select({ title: project.title })
        .from(project)
        .where(eq(project.id, projectId));
      if (!projectRow) throw new ProjectError(404, "project_not_found");
      const [pkg] = (
        await listArtifacts(db, actor.tenantId, {
          kind: APPROVAL_PACKAGE_KIND,
          limit: 1,
        })
      ).rows;
      if (!pkg) {
        throw new ProjectError(404, "package_not_found", { version });
      }
      const [newest] = (await listArtifactVersions(db, pkg.id, { limit: 1 }))
        .versions;
      const stored = await getArtifactVersion(db, pkg.id, version);
      if (!stored?.contentSha256 || !newest) {
        throw new ProjectError(404, "package_not_found", { version });
      }
      const bundle = parseApprovalPackageBundle(stored.content);
      const projectDocuments: PackageDocument[] = [];
      for (const source of bundle.manifest.sources) {
        if (EXCLUDED_PACKAGE_SOURCE_KINDS.has(source.kind)) continue;
        const row = await getArtifact(db, source.artifactId);
        if (!row || row.tenantId !== actor.tenantId) {
          continue;
        }
        const docVersion = await getArtifactVersion(
          db,
          source.artifactId,
          source.version,
        );
        if (docVersion?.contentSha256) {
          projectDocuments.push({
            kind: row.kind,
            title: docVersion.title,
            version: docVersion.version,
            sha256: docVersion.contentSha256,
            content: docVersion.content,
          });
        }
      }
      return {
        projectTitle: projectRow.title,
        artifactId: pkg.id,
        version: stored.version,
        latestVersion: newest.version,
        sha256: stored.contentSha256,
        title: stored.title,
        content: stored.content,
        projectDocuments,
      };
    },

    async recordPackageApproval(actor, projectId, ref) {
      await rawDB
        .insert(artifactImportApproval)
        .values({
          artifactId: ref.artifactId,
          version: ref.version,
          sha256: ref.sha256,
          kind: APPROVAL_PACKAGE_KIND,
          tenantId: actor.tenantId,
          projectId,
          principalId: actor.principalId,
        })
        .onConflictDoNothing();
    },

    async insertRound(round) {
      await rawDB.insert(approvalRound).values({
        id: round.roundId,
        tenantId: round.tenantId,
        projectId: round.projectId,
        artifactId: round.artifactId,
        packageVersion: round.packageVersion,
        packageSha256: round.packageSha256,
        startedBy: round.startedBy,
        expiryPreset: round.expiry,
        expiresAt: round.expiresAt,
        settledAt: round.settledAt,
        reviewers: round.reviewers,
        triage: round.triage,
        createdAt: round.createdAt,
      });
    },

    async listRounds(tenantId, projectId) {
      const rows = await rawDB
        .select()
        .from(approvalRound)
        .where(
          and(
            eq(approvalRound.tenantId, tenantId),
            eq(approvalRound.projectId, projectId),
          ),
        )
        .orderBy(desc(approvalRound.createdAt));
      return rows.map(toStoredRound);
    },

    async readRound(tenantId, projectId, roundId) {
      const [row] = await rawDB
        .select()
        .from(approvalRound)
        .where(roundIs(tenantId, projectId, roundId));
      return row && toStoredRound(row);
    },

    async updateRound(round) {
      await rawDB
        .update(approvalRound)
        .set(pickRoundChanges(round))
        .where(roundIs(round.tenantId, round.projectId, round.roundId));
    },

    async transactRound(tenantId, projectId, roundId, fn) {
      return rawDB.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(approvalRound)
          .where(roundIs(tenantId, projectId, roundId))
          .for("update");
        return fn(row && toStoredRound(row), async (updated) => {
          await tx
            .update(approvalRound)
            .set(pickRoundChanges(updated))
            .where(
              roundIs(updated.tenantId, updated.projectId, updated.roundId),
            );
        });
      });
    },

    async activeCoordinatorRunId(projectId) {
      const row = await activeCoordinator(rawDB, projectId);
      return row?.runId;
    },

    async listWorkspaceReviewers(tenantId) {
      const owner = reviewersOwner();
      if (owner === undefined) return [];
      const workspaceId = await resolveWorkspaceTenantId(tenantId);
      const { plugins } = await loadSettingsAt(
        rawDB,
        workspaceId,
        settingsScopeKey(),
      );
      return reviewersIn(savedPlugin(plugins, owner).value);
    },

    // Saved as the person who shares, who may because they manage the project, as before reviewers moved here.
    async saveWorkspaceReviewers(actor, projectId, additions) {
      const owner = reviewersOwner();
      if (owner === undefined)
        throw new ProjectError(409, "workspace_reviewers_unavailable");
      const workspaceId = await resolveWorkspaceTenantId(actor.tenantId);
      const { plugins } = await loadSettingsAt(
        rawDB,
        workspaceId,
        settingsScopeKey(),
      );
      const saved = savedPlugin(plugins, owner);
      const reviewers = reviewersIn(saved.value);
      for (const item of additions) {
        const name = item.name.trim();
        const persona = item.persona.trim();
        if (name === "" || persona === "") continue;
        let reviewer = reviewers.find(
          (entry) =>
            entry.name.toLowerCase() === name.toLowerCase() &&
            entry.persona.toLowerCase() === persona.toLowerCase(),
        );
        if (reviewer === undefined) {
          reviewer = { id: `ws-rev-${crypto.randomUUID()}`, name, persona };
          reviewers.push(reviewer);
        }
        reviewer.name = name;
        reviewer.persona = persona;
        setOptionalText(reviewer, "email", item.email);
        setOptionalText(reviewer, "goal", item.goal);
      }
      let value: PluginSettingsValue = {};
      if (saved.value !== null) value = structuredClone(saved.value);
      value[WORKSPACE_REVIEWERS_SETTING] = reviewers;
      const { conflicts } = await settings.save(
        { tenantId: workspaceId, principalId: actor.principalId },
        undefined,
        {
          command: "save_settings",
          idempotencyKey: crypto.randomUUID(),
          fields: {
            plugins: { [owner]: { value, baseVersion: saved.version } },
          },
        },
        {
          allowed: async () => {
            await authorizeProject(rawDB, actor, projectId, "manage");
          },
        },
      );
      if (conflicts.length > 0)
        throw new ProjectError(409, "workspace_reviewers_changed");
      return reviewers;
    },
  };
}
