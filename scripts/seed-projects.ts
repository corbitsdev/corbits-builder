import { createHubRuntime } from "@corbits-builder/hub/app";
import {
  readHubEnvironment,
  readMigrationEnvironment,
} from "@corbits-builder/hub/environment";
import { migrateDatabase } from "@corbits-builder/hub/migrate";
import type { HubServices } from "@corbits-builder/hub/services";
import {
  defaultSettings,
  scopeKey,
} from "@corbits-builder/hub/settings/policy";
import type { ApproachesMeta } from "@corbits-builder/schemas/approaches";
import {
  AppBundle,
  AppVersionMetadata,
  ApprovalPackageBundle,
  DesignBundle,
  DocumentWrite,
  type ApprovalPackageSource,
  type ArtifactContent,
  type ArtifactList,
  type ArtifactListItem,
  type ArtifactRef,
  type DesignChoiceReceipt,
} from "@corbits-builder/schemas/artifact";
import type { ProjectShipReceipt } from "@corbits-builder/schemas/project";
import { and, asc, eq, sql } from "drizzle-orm";
// Each is the module the hub itself writes these rows with.
import { createChildTenant, OWNER_ROLE } from "@corbits-builder/hub/access";
import { joinInstallRoot } from "@corbits-builder/hub/access/install-root";
import {
  artifactApproval,
  membership,
  membershipRole,
  project,
  settingsRecord,
  tenant,
  user,
} from "@corbits-builder/hub/db/schema";
import { actorKey } from "@corbits-builder/hub/lib/actor";
import { CATALOG } from "@corbits-builder/hub/plugins/catalog";
import { starterValues } from "@corbits-builder/plugin";
import { createProjectService } from "@corbits-builder/hub/projects/service";
import {
  MAX_LIST_LIMIT,
  createArtifact,
  getArtifactVersion,
  listArtifacts,
  type ArtifactDb,
} from "@corbits-builder/artifact-store";
import {
  SEED_FIXTURE_IDS,
  SEED_STAGES,
  SEED_WORKSPACE_REVIEWERS,
  loadSeedProjectFixtures,
  type SeedApprovalRound,
  type SeedApprovalRoundMetadata,
  type SeedFixtureId,
  type SeedFixtureSelector,
  type SeedProjectFixture,
  type SeedStage,
  type SeedWorkspaceReviewer,
} from "../test/seed/index.ts";

/** The person a seeded project's writes are recorded as, in the project's own tenant. */
export interface SeedActor {
  tenantId: string;
  userId: string;
}

const DEFAULT_DEV_USER = {
  email: "dev@corbits.local",
  name: "Local Developer",
  workspaceName: "Development Workspace",
  workspaceSlug: "dev-workspace",
} as const;

/** A workspace and the person who owns it. */
export interface ResolvedWorkspaceTenant {
  tenantId: string;
  userId: string;
}

export interface CreatedSeedProject {
  projectId: string;
  actor: SeedActor;
}

export interface SeedArtifactWriteInput {
  kind: string;
  title: string;
  content: string;
  openQuestions?: NonNullable<ArtifactContent["openQuestions"]>;
  approaches?: ApproachesMeta;
}

export interface SeedApprovalRoundInput {
  artifactId: string;
  packageVersion: number;
  packageSha256: string;
  round: SeedApprovalRoundMetadata;
}

/** What the seed reports of a project's documents. */
export type SeedArtifactList = Pick<
  ArtifactList,
  "artifacts" | "awaitingApproval"
>;

export interface SeedDeps {
  resolveWorkspaceTenant(tenantId?: string): Promise<ResolvedWorkspaceTenant>;
  seedWorkspaceReviewers(
    workspace: ResolvedWorkspaceTenant,
    reviewers: readonly SeedWorkspaceReviewer[],
  ): Promise<void>;
  createProject(
    workspace: ResolvedWorkspaceTenant,
    input: {
      fixtureId: SeedFixtureId;
      title: string;
      problemStatement: string;
    },
  ): Promise<CreatedSeedProject>;
  writeArtifact(
    actor: SeedActor,
    projectId: string,
    input: SeedArtifactWriteInput,
  ): Promise<ArtifactRef>;
  recordArtifactApproval(
    actor: SeedActor,
    projectId: string,
    ref: ArtifactRef,
  ): Promise<void>;
  chooseDesign(
    actor: SeedActor,
    projectId: string,
    input: { artifactId: string; version: number },
  ): Promise<DesignChoiceReceipt>;
  seedApprovalRound(
    actor: SeedActor,
    projectId: string,
    input: SeedApprovalRoundInput,
  ): Promise<SeedApprovalRound>;
  /** Records the starter the project's code began from, as a first build that names one does. */
  recordStarter(projectId: string, starter: string): Promise<void>;
  shipProject(actor: SeedActor, projectId: string): Promise<ProjectShipReceipt>;
  listArtifacts(actor: SeedActor, projectId: string): Promise<SeedArtifactList>;
}

export interface SeedDevelopmentProjectsOptions {
  fixture?: SeedFixtureSelector;
  stage?: SeedStage;
  approve?: boolean;
  tenantId?: string;
}

export interface SeededProjectSummary {
  fixtureId: SeedFixtureId;
  complexity: SeedProjectFixture["complexity"];
  projectId: string;
  projectTenantId: string;
  workspaceTenantId: string;
  title: string;
  stage: SeedStage;
  shippedAt: string | null;
  artifacts: ArtifactListItem[];
  awaitingApproval: string[];
  approvalRound?: SeedApprovalRound;
}

export interface SeedDevelopmentProjectsResult {
  workspaceTenantId: string;
  stage: SeedStage | undefined;
  approve: boolean;
  projects: SeededProjectSummary[];
}

const STAGE_ORDER: Record<SeedStage, number> = {
  idea: 0,
  brief: 1,
  planning: 2,
  design_options: 3,
  designed: 4,
  ready_to_build: 5,
  shipped: 6,
};

export interface ParsedSeedCliArgs {
  help: boolean;
  options: SeedDevelopmentProjectsOptions;
}

const VALID_FIXTURE_SELECTORS = new Set<string>([...SEED_FIXTURE_IDS, "all"]);
const VALID_SEED_STAGES = new Set<string>(SEED_STAGES);

function reachesStage(target: SeedStage, candidate: SeedStage): boolean {
  return STAGE_ORDER[target] >= STAGE_ORDER[candidate];
}

function isPastStage(target: SeedStage, candidate: SeedStage): boolean {
  return STAGE_ORDER[target] > STAGE_ORDER[candidate];
}

export async function seedDevelopmentProjects(
  deps: SeedDeps,
  options: SeedDevelopmentProjectsOptions = {},
): Promise<SeedDevelopmentProjectsResult> {
  const selector: SeedFixtureSelector = options.fixture ?? "all";
  const approve: boolean = options.approve ?? true;
  const fixtures = await loadSeedProjectFixtures(selector);
  const workspace = await deps.resolveWorkspaceTenant(options.tenantId);
  await deps.seedWorkspaceReviewers(workspace, SEED_WORKSPACE_REVIEWERS);

  const projects: SeededProjectSummary[] = [];

  for (const fixture of fixtures) {
    const stage: SeedStage =
      options.stage === undefined ? fixture.defaultStage : options.stage;
    const created = await deps.createProject(workspace, {
      fixtureId: fixture.id,
      title: fixture.title,
      problemStatement: fixture.problemStatement,
    });
    const { actor, projectId } = created;
    const docs = fixture.documents;
    const sourcePins: ApprovalPackageSource[] = [];

    if (reachesStage(stage, "brief")) {
      const briefRef = await deps.writeArtifact(actor, projectId, {
        kind: "problem_brief",
        title: docs.problem_brief.title,
        content: docs.problem_brief.content,
      });
      sourcePins.push({ ...briefRef, title: docs.problem_brief.title });
      if (approve || isPastStage(stage, "brief")) {
        await deps.recordArtifactApproval(actor, projectId, briefRef);
      }
    }

    if (reachesStage(stage, "planning")) {
      const constraintsRef = await deps.writeArtifact(actor, projectId, {
        kind: "constraints",
        title: docs.constraints.title,
        content: docs.constraints.content,
      });
      sourcePins.push({ ...constraintsRef, title: docs.constraints.title });
      const approachesRef = await deps.writeArtifact(actor, projectId, {
        kind: "approaches",
        title: docs.approaches.title,
        content: docs.approaches.content,
        approaches: docs.approaches.approaches,
      });
      sourcePins.push({ ...approachesRef, title: docs.approaches.title });
      const prdRef = await deps.writeArtifact(actor, projectId, {
        kind: "product_requirements",
        title: docs.product_requirements.title,
        content: docs.product_requirements.content,
      });
      sourcePins.push({
        ...prdRef,
        title: docs.product_requirements.title,
      });
      if (approve || isPastStage(stage, "planning")) {
        await deps.recordArtifactApproval(actor, projectId, constraintsRef);
        await deps.recordArtifactApproval(actor, projectId, approachesRef);
        await deps.recordArtifactApproval(actor, projectId, prdRef);
      }
    }

    let pickedDesignOptionRef: ArtifactRef | undefined;
    if (reachesStage(stage, "design_options")) {
      for (const option of fixture.designOptions) {
        const optionRef = await deps.writeArtifact(actor, projectId, {
          kind: "design_option",
          title: option.title,
          content: JSON.stringify(option.bundle),
        });
        if (
          option.title === fixture.chosenDesignOption ||
          option.conceptId === fixture.chosenConceptId
        ) {
          pickedDesignOptionRef = optionRef;
        }
      }
    }

    if (reachesStage(stage, "designed")) {
      if (!pickedDesignOptionRef) {
        throw new Error(
          `Fixture ${fixture.id} is missing chosen design option "${fixture.chosenDesignOption}"`,
        );
      }
      const chosenDesign = await deps.chooseDesign(actor, projectId, {
        artifactId: pickedDesignOptionRef.artifactId,
        version: pickedDesignOptionRef.version,
      });
      sourcePins.push({
        ...chosenDesign.design,
        title: chosenDesign.concept,
      });
    }

    if (reachesStage(stage, "ready_to_build")) {
      const buildPlanRef = await deps.writeArtifact(actor, projectId, {
        kind: "build_plan",
        title: docs.build_plan.title,
        content: docs.build_plan.content,
      });
      sourcePins.push({ ...buildPlanRef, title: docs.build_plan.title });
      if (approve || isPastStage(stage, "ready_to_build")) {
        await deps.recordArtifactApproval(actor, projectId, buildPlanRef);
      }
    }

    let approvalRound: SeedApprovalRound | undefined;
    if (
      reachesStage(stage, "ready_to_build") &&
      fixture.approvalPackage !== undefined
    ) {
      const livePackageBundle = ApprovalPackageBundle.assert({
        ...fixture.approvalPackage.bundle,
        manifest: {
          ...fixture.approvalPackage.bundle.manifest,
          sources:
            sourcePins.length > 0
              ? sourcePins
              : fixture.approvalPackage.bundle.manifest.sources,
        },
      });
      const packageRef = await deps.writeArtifact(actor, projectId, {
        kind: "approval_package",
        title: fixture.approvalPackage.title,
        content: JSON.stringify(livePackageBundle),
      });
      if (fixture.approvalRound !== undefined) {
        await deps.recordArtifactApproval(actor, projectId, packageRef);
        approvalRound = await deps.seedApprovalRound(actor, projectId, {
          artifactId: packageRef.artifactId,
          packageVersion: packageRef.version,
          packageSha256: packageRef.sha256,
          round: fixture.approvalRound,
        });
      }
    }

    let shippedAt: string | null = null;
    if (reachesStage(stage, "shipped")) {
      await deps.writeArtifact(actor, projectId, {
        kind: "app",
        title: "App",
        content: JSON.stringify(fixture.app),
      });
      await deps.recordStarter(projectId, fixture.appStarter);
      const shipReceipt = await deps.shipProject(actor, projectId);
      shippedAt = shipReceipt.shippedAt;
    }

    const listed = await deps.listArtifacts(actor, projectId);
    projects.push({
      fixtureId: fixture.id,
      complexity: fixture.complexity,
      projectId,
      projectTenantId: actor.tenantId,
      workspaceTenantId: workspace.tenantId,
      title: fixture.title,
      stage,
      shippedAt,
      artifacts: listed.artifacts,
      awaitingApproval: listed.awaitingApproval,
      ...(approvalRound === undefined ? {} : { approvalRound }),
    });
  }

  return {
    workspaceTenantId: workspace.tenantId,
    stage: options.stage,
    approve,
    projects,
  };
}

// The workspace a person owns, earliest first; with `tenantId`, that workspace's owner.
async function workspaceOwner(
  db: HubServices["db"]["db"],
  tenantId?: string,
): Promise<ResolvedWorkspaceTenant | undefined> {
  const [owned] = await db
    .select({ tenantId: tenant.id, userId: membership.userId })
    .from(tenant)
    .innerJoin(membership, eq(membership.tenantId, tenant.id))
    .innerJoin(
      membershipRole,
      and(
        eq(membershipRole.membershipId, membership.id),
        eq(membershipRole.roleId, OWNER_ROLE.id),
      ),
    )
    .where(
      and(
        eq(tenant.kind, "workspace"),
        eq(membership.status, "active"),
        tenantId === undefined ? undefined : eq(tenant.id, tenantId),
      ),
    )
    .orderBy(asc(tenant.createdAt), asc(membership.createdAt))
    .limit(1);
  return owned;
}

/**
 * The given workspace, else the first one a person owns, else a new one for the first person who
 * signed up, or for a local developer account when nobody has.
 */
async function resolveOrCreateWorkspace(
  services: HubServices,
  installRootId: string,
  requestedTenantId?: string,
): Promise<ResolvedWorkspaceTenant> {
  const db = services.db.db;
  if (requestedTenantId) {
    const owned = await workspaceOwner(db, requestedTenantId);
    if (!owned)
      throw new Error(
        `No workspace ${requestedTenantId} with an active owner was found`,
      );
    return owned;
  }
  const existing = await workspaceOwner(db);
  if (existing) return existing;

  const [firstUser] = await db
    .select({ id: user.id })
    .from(user)
    .orderBy(asc(user.createdAt))
    .limit(1);
  const userId = firstUser?.id ?? crypto.randomUUID();
  if (!firstUser)
    await db.insert(user).values({
      id: userId,
      email: DEFAULT_DEV_USER.email,
      name: DEFAULT_DEV_USER.name,
      emailVerified: true,
    });
  await joinInstallRoot(db, installRootId, userId);
  const workspace = await createChildTenant(db, {
    kind: "workspace",
    parentId: installRootId,
    name: DEFAULT_DEV_USER.workspaceName,
    slug: `${DEFAULT_DEV_USER.workspaceSlug}-${crypto.randomUUID().slice(0, 8)}`,
    userId,
  });
  return { tenantId: workspace.id, userId };
}

/** Seeds through the hub's services: its tenancy, its project service and its documents library. */
export function createHubSeedDeps(
  services: HubServices,
  installRootId: string,
): SeedDeps {
  const db = services.db.db;
  const artifactDb: ArtifactDb = db;
  const projects = createProjectService({
    db: services.db,
    access: services.access,
    coordinators: services.coordinators,
    codeRoles: [],
  });
  const person = (userId: string) => actorKey({ kind: "person", id: userId });

  async function approve(
    actor: SeedActor,
    projectId: string,
    ref: ArtifactRef,
  ) {
    await db
      .insert(artifactApproval)
      .values({
        ...ref,
        tenantId: actor.tenantId,
        projectId,
        approvedByUserId: actor.userId,
      })
      .onConflictDoNothing();
  }

  return {
    resolveWorkspaceTenant: (tenantId) =>
      resolveOrCreateWorkspace(services, installRootId, tenantId),

    async seedWorkspaceReviewers(workspace, reviewers) {
      await db
        .insert(settingsRecord)
        .values({
          tenantId: workspace.tenantId,
          scopeKey: scopeKey({ kind: "tenant" }),
          fields: {
            ...defaultSettings(),
            plugins: {
              "stakeholder-approvals": {
                value: { reviewers: [...reviewers] },
                version: 1,
              },
            },
          },
        })
        .onConflictDoNothing();
    },

    async createProject(workspace, input) {
      const projectId = crypto.randomUUID();
      await projects.mutate(
        { kind: "person", id: workspace.userId, tenantId: workspace.tenantId },
        projectId,
        {
          mutationId: crypto.randomUUID(),
          idempotencyKey: crypto.randomUUID(),
          command: "create_project",
          payload: {
            title: input.title,
            problemStatement: input.problemStatement,
          },
        },
      );
      const [created] = await db
        .select({ tenantId: project.tenantId })
        .from(project)
        .where(eq(project.id, projectId));
      if (!created) throw new Error(`Project ${projectId} was not created`);
      return {
        projectId,
        actor: { tenantId: created.tenantId, userId: workspace.userId },
      };
    },

    async writeArtifact(actor, _projectId, input) {
      const bundled =
        input.kind === "design_option" ||
        input.kind === "design" ||
        input.kind === "approval_package";
      if (input.kind === "design_option" || input.kind === "design") {
        DesignBundle.assert(JSON.parse(input.content));
      } else if (input.kind === "app") {
        AppBundle.assert(JSON.parse(input.content));
      } else if (input.kind === "approval_package") {
        ApprovalPackageBundle.assert(JSON.parse(input.content));
      } else {
        DocumentWrite.assert(input);
      }

      // A seeded app stands for one a coder's passing check filed, so it records that source as
      // the hub does; without one the project's code would be of unknown origin.
      const metadata =
        input.kind === "app"
          ? AppVersionMetadata.assert({
              source: "check",
              bytes: Buffer.byteLength(input.content),
            })
          : bundled
            ? undefined
            : {
                openQuestions: input.openQuestions ?? [],
                ...(input.approaches ? { approaches: input.approaches } : {}),
              };
      // What a specialist files is a run's work; the documents stand for the person's own.
      const origin = bundled || input.kind === "app" ? "workflow" : "manual";

      const created = await artifactDb.transaction((tx) =>
        createArtifact(tx, {
          scope: {
            tenantId: actor.tenantId,
            principalId: person(actor.userId),
          },
          ownerPrincipalId: person(actor.userId),
          kind: input.kind,
          title: input.title,
          content: input.content,
          ...(metadata ? { metadata } : {}),
          source: { origin },
        }),
      );
      return {
        artifactId: created.id,
        kind: created.kind,
        version: created.version,
        sha256: created.contentSha256!,
      };
    },

    recordArtifactApproval: approve,

    async chooseDesign(actor, projectId, input) {
      const option = await getArtifactVersion(
        artifactDb,
        input.artifactId,
        input.version,
      );
      if (!option || option.content === null) {
        throw new Error(`Design option ${input.artifactId} not found`);
      }
      const created = await artifactDb.transaction((tx) =>
        createArtifact(tx, {
          scope: {
            tenantId: actor.tenantId,
            principalId: person(actor.userId),
          },
          ownerPrincipalId: person(actor.userId),
          kind: "design",
          title: option.title,
          content: option.content,
          source: { origin: "manual" },
        }),
      );
      const design: ArtifactRef = {
        artifactId: created.id,
        kind: created.kind,
        version: created.version,
        sha256: created.contentSha256!,
      };
      await approve(actor, projectId, design);
      return { concept: option.title, design };
    },

    async seedApprovalRound(_actor, projectId, input) {
      const round: SeedApprovalRound = {
        id: crypto.randomUUID(),
        packageVersion: input.packageVersion,
        status: "open",
        createdAt: new Date().toISOString(),
        reviewers: input.round.reviewers.map((reviewer) => ({
          id: reviewer.id,
          name: reviewer.name,
          persona: reviewer.persona,
          ...(reviewer.email === undefined ? {} : { email: reviewer.email }),
          ...(reviewer.goal === undefined ? {} : { goal: reviewer.goal }),
          ...(reviewer.decision === undefined
            ? {}
            : { decision: reviewer.decision }),
        })),
      };
      const patch = JSON.stringify({ "stakeholder-approvals.rounds": [round] });
      await db
        .update(project)
        .set({ values: sql`${project.values} || ${patch}::jsonb` })
        .where(eq(project.id, projectId));
      return round;
    },

    async recordStarter(projectId, name) {
      const starter = CATALOG.appStarters.get(name);
      if (starter === undefined)
        throw new Error(`No installed plugin offers the starter ${name}`);
      const patch = JSON.stringify(starterValues({ name, starter }));
      await db
        .update(project)
        .set({ values: sql`${project.values} || ${patch}::jsonb` })
        .where(eq(project.id, projectId));
    },

    shipProject: (actor, projectId) =>
      projects.ship(
        { kind: "person", id: actor.userId, tenantId: actor.tenantId },
        projectId,
        true,
      ),

    async listArtifacts(actor, projectId) {
      const page = await listArtifacts(artifactDb, actor.tenantId, {
        limit: MAX_LIST_LIMIT,
      });
      const approvals = await db
        .select({
          artifactId: artifactApproval.artifactId,
          version: artifactApproval.version,
        })
        .from(artifactApproval)
        .where(
          and(
            eq(artifactApproval.tenantId, actor.tenantId),
            eq(artifactApproval.projectId, projectId),
          ),
        );
      const approvedByArtifact = new Map<string, number>();
      for (const row of approvals) {
        const prev = approvedByArtifact.get(row.artifactId);
        if (prev === undefined || row.version > prev) {
          approvedByArtifact.set(row.artifactId, row.version);
        }
      }

      const artifacts: ArtifactListItem[] = [];
      const awaitingApproval: string[] = [];
      for (const item of page.rows) {
        const approvedVersion = approvedByArtifact.get(item.id);
        artifacts.push({
          artifactId: item.id,
          kind: item.kind,
          title: item.title,
          version: item.version,
          sha256: item.contentSha256!,
          filedAt: item.updatedAt.toISOString(),
          ...(approvedVersion !== undefined ? { approvedVersion } : {}),
        });
        if (
          approvedVersion !== item.version &&
          item.kind !== "design_option" &&
          item.kind !== "design" &&
          item.kind !== "app" &&
          item.kind !== "approval_package"
        ) {
          awaitingApproval.push(item.kind);
        }
      }
      return { artifacts, awaitingApproval };
    },
  };
}

export function seedUsageText(): string {
  return [
    "Usage: bun run dev:seed [options]",
    "",
    "Seeds dummy Builder projects across lifecycle stages for local development.",
    "",
    "Options:",
    "  --fixture=<id|all>       Fixture to seed: habit-tracker | field-service-dispatch | clinical-trial-intake | all (default: all)",
    "  --stage=<stage>          Target stage: idea | brief | planning | design_options | designed | ready_to_build | shipped (default: each fixture's defaultStage)",
    "  --approve / --no-approve Approve documents at the target stage (default: --approve; upstream prerequisites are always approved)",
    "  --tenant=<tenantId>      Target workspace tenant ID (alias: --tenant-id=<tenantId>; defaults to first workspace tenant)",
    "  --help, -h               Show this help message",
  ].join("\n");
}

export function parseSeedCliArgs(argv: readonly string[]): ParsedSeedCliArgs {
  const options: SeedDevelopmentProjectsOptions = {
    fixture: "all",
    approve: true,
  };
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--approve") {
      options.approve = true;
      continue;
    }
    if (arg === "--no-approve") {
      options.approve = false;
      continue;
    }
    if (arg.startsWith("--approve=")) {
      const value = arg.slice("--approve=".length);
      if (value !== "true" && value !== "false") {
        throw new Error(`Invalid --approve value: ${value}`);
      }
      options.approve = value === "true";
      continue;
    }
    if (arg === "--fixture" || arg.startsWith("--fixture=")) {
      const value =
        arg === "--fixture" ? argv[++index] : arg.slice("--fixture=".length);
      if (!value || !VALID_FIXTURE_SELECTORS.has(value)) {
        throw new Error(
          `Invalid --fixture value "${String(value)}". Expected one of: ${[...VALID_FIXTURE_SELECTORS].join(", ")}`,
        );
      }
      options.fixture = value as SeedFixtureSelector;
      continue;
    }
    if (arg === "--stage" || arg.startsWith("--stage=")) {
      const value =
        arg === "--stage" ? argv[++index] : arg.slice("--stage=".length);
      if (!value || !VALID_SEED_STAGES.has(value)) {
        throw new Error(
          `Invalid --stage value "${String(value)}". Expected one of: ${SEED_STAGES.join(", ")}`,
        );
      }
      options.stage = value as SeedStage;
      continue;
    }
    if (
      arg === "--tenant" ||
      arg === "--tenant-id" ||
      arg.startsWith("--tenant=") ||
      arg.startsWith("--tenant-id=")
    ) {
      let value: string | undefined;
      if (arg === "--tenant" || arg === "--tenant-id") {
        value = argv[++index];
      } else if (arg.startsWith("--tenant=")) {
        value = arg.slice("--tenant=".length);
      } else {
        value = arg.slice("--tenant-id=".length);
      }
      if (!value) {
        throw new Error("Missing tenant ID for --tenant / --tenant-id");
      }
      options.tenantId = value;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }

  return { help, options };
}

// Reads the hub's environment from `rawEnvironment`, or this process's own when none is given. The
// hub's runtime is composed as `bun run auth:bootstrap` composes it, and never started: the seed
// needs its services, not its worker.
export async function runDevelopmentSeed(
  rawEnvironment?: Record<string, string | undefined>,
  options: SeedDevelopmentProjectsOptions = {},
): Promise<SeedDevelopmentProjectsResult> {
  const environment = readHubEnvironment(rawEnvironment);
  await migrateDatabase(readMigrationEnvironment(rawEnvironment));
  const runtime = await createHubRuntime(environment);
  try {
    return await seedDevelopmentProjects(
      createHubSeedDeps(runtime.services, runtime.installRootId),
      options,
    );
  } finally {
    await runtime.close();
  }
}

export async function main(argv: readonly string[] = process.argv.slice(2)) {
  const parsed = parseSeedCliArgs(argv);
  if (parsed.help) {
    console.log(seedUsageText());
    return;
  }

  const result = await runDevelopmentSeed(undefined, parsed.options);
  console.log(
    JSON.stringify(
      {
        seeded: true,
        workspaceTenantId: result.workspaceTenantId,
        stage: result.stage,
        approve: result.approve,
        projects: result.projects.map((project) => ({
          fixtureId: project.fixtureId,
          complexity: project.complexity,
          projectId: project.projectId,
          projectTenantId: project.projectTenantId,
          title: project.title,
          stage: project.stage,
          shippedAt: project.shippedAt,
          artifactKinds: project.artifacts.map((item) => item.kind),
          awaitingApproval: project.awaitingApproval,
          approvalRoundId: project.approvalRound?.id ?? null,
        })),
      },
      null,
      2,
    ),
  );
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ seeded: false, error: message }));
    process.exitCode = 1;
  }
}
