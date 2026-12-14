import { stat } from "node:fs/promises";
import { type } from "arktype";
import { and, eq, isNotNull } from "drizzle-orm";
import {
  archiveArtifact,
  createArtifact,
  findOrVersionArtifact,
  getArtifact,
  getArtifactVersion,
  listArtifacts,
  listArtifactVersions,
  MAX_LIST_LIMIT,
  VersionConflictError,
  writeArtifactVersion,
  type ArtifactDb,
  type ResolvedPrincipal,
} from "@corbits-builder/artifact-store";
import { getLogger } from "@corbits-builder/log";
import {
  hasCode,
  declaredRun,
  type Fact,
  type Role,
  type Shown,
} from "@corbits-builder/plugin";
import {
  ArtifactKindWrite,
  AppBundle,
  AppVersionMetadata,
  ArtifactRead,
  DesignBundle,
  DesignChoice,
  DesignTweaks,
  DocumentContent,
  MATERIAL_KIND,
  MAX_APPROVAL_PACKAGE_BYTES,
  isDocumentKind,
  type AcceptanceChecklist,
  type AcceptedMaterials,
  type AppSnapshotReceipt,
  type AppSnapshotState,
  type AppVersion,
  type AppVersionList,
  type ArtifactContent,
  type ArtifactList,
  type ArtifactListItem,
  type ArtifactRef,
  type DesignChoiceReceipt,
  type DesignDraft,
  type DesignTweaksReceipt,
  type LiveApp,
  type MaterialReceipt,
  type MaterialRemovedReceipt,
  type UserManual,
} from "@corbits-builder/schemas/artifact";
import type { AppRun } from "@corbits-builder/schemas/sandbox";
import { OpenQuestions } from "@corbits-builder/schemas/questions";
import {
  ApproachesMeta,
  approachesIssue,
} from "@corbits-builder/schemas/approaches";
import {
  type ExportSection,
  exportSection,
  ProjectExport,
  ProjectExportMaterial,
} from "@corbits-builder/schemas/project";
import { downloadName } from "@corbits-builder/schemas/download-name";
import { zip, type ZipEntry } from "@corbits/zip";
import type { HubServices } from "../services.ts";
import { artifactApproval, project, runAction } from "../db/schema.ts";
import { parseJson } from "../lib/json.ts";
import { RequestError, typeIssues } from "../http/errors.ts";
import type { LiveApps } from "../live-app/runner.ts";
import { CATALOG, runRole } from "../plugins/catalog.ts";
import { appContent, bundleFiles } from "../builds/app-snapshot.ts";
import { workspaceHoldsApp } from "../builds/app-workspace.ts";
import { loadSettings } from "../settings/policy.ts";
import {
  agentDecidesApprovals,
  awaitingApproval,
  preferenceGuidance,
  resolvePreferences,
} from "../config/preferences.ts";
import {
  coordinatorTweaksNote,
  designerTweaksNote,
} from "../config/design-tweaks.ts";
import { designChosenNote } from "../config/design.ts";
import { materialRemovedNote, materialsNote } from "../config/materials.ts";
import { requestErrorMetadata } from "../request-error.ts";
import { readStoredValues } from "../values/store.ts";
import type { ProjectState } from "../values/project-values.ts";
import { approvedVersion } from "./approvals.ts";
import {
  APPROVAL_PACKAGE_KIND,
  assembleApprovalPackage,
  EXCLUDED_PACKAGE_SOURCE_KINDS,
  parseApprovalPackageBundle,
  sealedAssignment,
  validateApprovalPackage,
  type PackageDocument,
  type StoredSourceReader,
} from "./approval-package.ts";
import {
  demoLogin,
  designDraftOf,
  designSizeIssue,
  editDesignStyles,
  manualPictures,
  readAcceptance,
  readDemoLogin,
  readDesignBundle,
  readDesignDraft,
  readUserManual,
} from "./design-draft.ts";
import {
  continueTokenSet,
  DESIGN_STYLES,
  setThemeTokens,
} from "./design-tweaks.ts";
import { startingDesign } from "./design-themes.ts";
import {
  acceptedMaterials,
  materialContent,
  materialMimeType,
  materialsRefusal,
} from "./materials.ts";
import { actorKey, HOST_PRINCIPAL, type Actor } from "../lib/actor.ts";
import { COORDINATOR } from "../projects/coordinator-role.ts";
import {
  authorized,
  type ProjectAccess,
  type ProjectGrant,
} from "../projects/project-access.ts";
import {
  isLive,
  projectRecords,
  specialistRuns,
  type ProjectRuns,
} from "../projects/project-runs.ts";

const log = getLogger(["corbits-builder", "hub", "artifacts"]);

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const isUuid = (value: string) => new RegExp("^" + UUID + "$", "i").test(value);
// The coder task names documents as id@version@sha256 tokens.
const PINNED_REF = new RegExp("^(" + UUID + ")@(\\d+)@([a-f0-9]{64})$", "i");

// An imported bundle's paths and a material's filename are the importer's text: none may climb
// out of the directory it is archived under.
const isContainedPath = (path: string) =>
  !path.startsWith("/") && !path.split(/[\\/]/).includes("..");

// A zip entry's bytes, copied out of whatever buffer a file was read into.
const entryData = (data: string | Uint8Array): ZipEntry["data"] =>
  typeof data === "string" ? data : new Uint8Array(data);

// A file's extension: a dot and a few letters or digits at the name's end.
const EXTENSION = /\.[\p{L}\p{N}]{1,12}$/u;

// Earlier and imported document versions can omit open questions.
// An approaches version can include the metadata for side-by-side comparison.
const DocumentMetadata = type({
  "openQuestions?": OpenQuestions,
  "approaches?": ApproachesMeta,
});
const documentMetadataOf = (metadata: unknown) =>
  DocumentMetadata.assert(metadata ?? {});
const openQuestionsOf = (metadata: unknown) =>
  documentMetadataOf(metadata).openQuestions ?? [];

/** The project's app repository as documents read and write it. */
export type AppRepositoryReads = {
  /** The tip of main and the app it holds, if any; undefined for a project with no repository. */
  main(
    projectId: string,
  ): Promise<
    { commit: string; app?: { bundle: typeof AppBundle.infer } } | undefined
  >;
  /** Saves files into one folder of main; the new version, or undefined while main holds no app. */
  saveFolder(
    projectId: string,
    folder: string,
    files: Readonly<Record<string, string>>,
  ): Promise<string | undefined>;
};

export type ArtifactServiceOptions = {
  services: Pick<HubServices, "db" | "runs" | "workspaces">;
  grants: ProjectAccess;
  /** How the service reads and writes the project's runs, as its caller. */
  projectRuns: Pick<ProjectRuns, "mail" | "tell" | "coordinator" | "inFlight">;
  appRepository: AppRepositoryReads;
  /** The inputs the project's coordinator model reads, as capability names (vision-input, document-input). */
  coordinatorInputs(projectId: string): Promise<readonly string[]>;
  liveApps?: LiveApps;
};

// A material's or design option's title as the name of its file or folder in an export, cut as a
// download's name is; `taken` holds the folder's names so far, compared as a case-blind system
// compares them, and a repeat is numbered rather than written over. A file keeps its extension
// whole when its name is cut, so it still opens with its program.
export function exportedName(
  title: string,
  fallback: string,
  taken: Set<string>,
  kind: "file" | "folder",
) {
  const clean = title.trim();
  const dot = kind === "file" ? clean.search(EXTENSION) : -1;
  const stem = dot < 0 ? clean : clean.slice(0, dot);
  const named = (kept: readonly string[]) => {
    const name = downloadName(stem, kept, fallback);
    return dot < 0 ? name : name + clean.slice(dot);
  };
  let name = named([]);
  for (let copy = 2; taken.has(name.toLowerCase()); copy++)
    name = named([String(copy)]);
  taken.add(name.toLowerCase());
  return name;
}

async function isDirectory(path: string) {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return false;
    throw error;
  }
}

function validateArtifactWriteContent(
  input: typeof ArtifactKindWrite.infer,
): boolean {
  const bundled =
    input.kind === "design" ||
    input.kind === "design_option" ||
    input.kind === "app" ||
    input.kind === "approval_package";
  if (bundled && input.openQuestions)
    throw new RequestError(400, "invalid_artifact_write", {
      issues: [
        {
          path: "openQuestions",
          message: `goes on documents; write this ${input.kind} without it`,
        },
      ],
    });
  if (input.approaches) {
    if (input.kind !== "approaches")
      throw new RequestError(400, "invalid_artifact_write", {
        issues: [
          {
            path: "approaches",
            message: `goes on the approaches document; write this ${input.kind} without it`,
          },
        ],
      });
    const issue = approachesIssue(input.approaches);
    if (issue)
      throw new RequestError(400, "invalid_artifact_write", {
        issues: [issue],
      });
  }
  if (
    input.kind === "design" ||
    input.kind === "design_option" ||
    input.kind === "app"
  ) {
    const bundle = (input.kind === "app" ? AppBundle : DesignBundle)(
      parseJson(input.content),
    );
    if (bundle instanceof type.errors)
      throw new RequestError(400, "invalid_" + input.kind, {
        issues: typeIssues(bundle, "content"),
      });
    if (input.kind !== "app") {
      const issue = designSizeIssue(
        bundle.files,
        Buffer.byteLength(input.content),
      );
      if (issue) throw new RequestError(413, "design_too_large", issue);
    }
  }
  // An app is as large as it is.
  if (input.kind === "approval_package") {
    const bytes = Buffer.byteLength(input.content);
    if (bytes > MAX_APPROVAL_PACKAGE_BYTES)
      throw new RequestError(413, "approval_package_too_large", {
        bytes,
        limit: MAX_APPROVAL_PACKAGE_BYTES,
      });
    parseApprovalPackageBundle(input.content);
  } else if (!bundled) {
    const document = DocumentContent(input.content);
    if (document instanceof type.errors)
      throw new RequestError(400, "invalid_artifact_write", {
        issues: typeIssues(document, "content"),
      });
  }
  return bundled;
}

// Every version of the artifact, newest first, read a page at a time.
async function* everyVersion(
  db: ArtifactDb,
  artifactId: string,
  options: { cursor?: number; limit?: number } = {},
) {
  let cursor = options.cursor;
  const limit = options.limit ?? MAX_LIST_LIMIT;
  do {
    const filters: { limit: number; cursor?: number } = { limit };
    if (cursor !== undefined) filters.cursor = cursor;
    const page = await listArtifactVersions(db, artifactId, filters);
    yield* page.versions;
    cursor = page.nextCursor === null ? undefined : Number(page.nextCursor);
  } while (cursor !== undefined);
}

/**
 * The project's document of the kind an agent asked for, by its exact kind. The refusal names what
 * is filed so the agent can choose: a model that re-reads to confirm a miss trips the repetition
 * brake, and tool wrappers relay only the hint.
 */
async function documentOfKind(db: ArtifactDb, tenantId: string, kind: string) {
  const [exact] = (await listArtifacts(db, tenantId, { kind, limit: 1 })).rows;
  if (exact) return exact;
  const { rows } = await listArtifacts(db, tenantId, { limit: MAX_LIST_LIMIT });
  const filed = rows.filter((row) => row.contentSha256);
  const listed = filed.map((row) => `${row.kind} ("${row.title}")`).join(", ");
  throw new RequestError(404, "artifact_not_found", {
    hint: filed.length
      ? `no document of kind ${kind} is filed; call again with the kind of one of the filed documents: ${listed}`
      : `no document of kind ${kind} is filed; this project has no documents yet`,
  });
}

function readProjectPackageSource(
  db: ArtifactDb,
  tenantId: string,
  isApproved: (
    artifactId: string,
    kind: string,
    version: number,
  ) => Promise<boolean>,
): StoredSourceReader {
  return async (artifactId, version) => {
    if (!isUuid(artifactId)) return undefined;
    const row = await getArtifact(db, artifactId);
    if (!row || row.tenantId !== tenantId) return undefined;
    const stored = await getArtifactVersion(db, artifactId, version);
    if (!stored?.contentSha256) return undefined;
    return {
      kind: row.kind,
      version: stored.version,
      sha256: stored.contentSha256,
      approved: await isApproved(artifactId, row.kind, stored.version),
    };
  };
}

/**
 * Whether the project's app has had its first build: a version filed after a coder's passing
 * check, where an import is recorded as one.
 */
export async function appBuilt(db: ArtifactDb, tenantId: string) {
  const [app] = (await listArtifacts(db, tenantId, { kind: "app", limit: 1 }))
    .rows;
  if (!app) return false;
  for await (const row of everyVersion(db, app.id))
    if (AppVersionMetadata.assert(row.metadata).source === "check") return true;
  return false;
}

/** The saved app's version as a check records it: its commit, or v<N> for a filed version. */
export function savedAppVersion(
  saved: { commit: string } | { version: number },
) {
  if ("commit" in saved) return saved.commit;
  return `v${saved.version}`;
}

// The documents library's scope for a write: the project's tenant, authored by the caller.
const scopeOf = (grant: ProjectGrant): ResolvedPrincipal => ({
  tenantId: grant.tenantId,
  principalId: actorKey(grant.caller),
});
const ownerOf = (grant: ProjectGrant) =>
  grant.caller.kind === "person" ? actorKey(grant.caller) : null;

/**
 * A project's documents, design, app and the runs that work on them. A project is its own tenant,
 * so the documents library's tenant scope is the project scope; the hub adds the project's grants
 * and the exact versions each approval covered.
 */
export function createArtifactService(options: ArtifactServiceOptions) {
  const { services, grants, projectRuns, appRepository, liveApps } = options;
  const { runs } = services;
  const rawDB = services.db.db;
  const db: ArtifactDb = rawDB;

  const writesCode = (role: Role) => role.writesCode === true;
  const designs = (role: Role) => role.designs === true;

  async function archiveName(projectId: string) {
    const [row] = await rawDB
      .select({ title: project.title })
      .from(project)
      .where(eq(project.id, projectId));
    // The name is the archive's one top directory and its filename.
    return downloadName(row!.title);
  }

  // The project's specialist runs whose role matches, newest first, each with the workspace its
  // slot keeps.
  async function roleRuns(
    grant: ProjectGrant,
    matches: (role: Role) => boolean,
    live: boolean,
  ) {
    const found = await specialistRuns(
      services.db,
      runs,
      await grant.runActor(),
      grant.projectId,
      live ? { live } : {},
    );
    return found.flatMap((run) => {
      const role = CATALOG.role(run.role);
      return role && matches(role)
        ? [
            {
              ...run,
              dir: services.workspaces.directoryOf(grant.projectId, run.slot),
            },
          ]
        : [];
    });
  }

  // The newest coder run's workspace, or why it cannot be snapshotted. Only the newest run is the
  // app's current code; an older run's workspace is stale.
  async function newestCoderWorkspace(
    grant: ProjectGrant,
  ): Promise<
    { runId: string; dir: string } | Exclude<AppSnapshotState, { ready: true }>
  > {
    const [run] = await roleRuns(grant, writesCode, false);
    if (!run) return { ready: false, code: "coder_run_not_found" };
    const unavailable = (
      reason: NonNullable<
        Extract<AppSnapshotState, { ready: false }>["reason"]
      >,
    ) =>
      ({
        ready: false,
        code: "app_workspace_unavailable",
        runId: run.runId,
        reason,
      }) as const;
    if (!(await isDirectory(run.dir))) return unavailable("workspace_missing");
    if (!(await workspaceHoldsApp(run.dir)))
      return unavailable("workspace_empty");
    return { runId: run.runId, dir: run.dir };
  }

  // The newest app version a passing check or an import filed. A snapshot is a person's copy of
  // the workspace at any moment, so it never seeds the next coder or stands as the saved app of a
  // project whose app repository holds none.
  async function mainLineVersion(artifactId: string) {
    for await (const row of everyVersion(db, artifactId))
      if (AppVersionMetadata.assert(row.metadata).source !== "snapshot")
        return row;
    return undefined;
  }

  // An app's snapshots sit beside its main line, so it is compared with that line; and its title
  // is whatever its last writer called it, so only a design's title counts as a change.
  async function unchangedWrite(
    existing: { id: string; version: number },
    kind: string,
    title: string,
    content: string,
  ): Promise<ArtifactRef | undefined> {
    if (kind !== "app" && kind !== "design" && kind !== "design_option")
      return undefined;
    const held =
      kind === "app"
        ? (await mainLineVersion(existing.id))?.version
        : existing.version;
    if (held === undefined) return undefined;
    const stored = await getArtifactVersion(db, existing.id, held);
    if (
      !stored?.contentSha256 ||
      stored.content !== content ||
      (kind !== "app" && stored.title !== title)
    )
      return undefined;
    return {
      artifactId: existing.id,
      kind,
      version: stored.version,
      sha256: stored.contentSha256,
    };
  }

  // The project's main-line app version.
  async function filedApp(tenantId: string) {
    const [row] = (await listArtifacts(db, tenantId, { kind: "app", limit: 1 }))
      .rows;
    if (!row) return undefined;
    const mainLine = await mainLineVersion(row.id);
    if (mainLine === undefined) return undefined;
    const stored = await getArtifactVersion(db, row.id, mainLine.version);
    if (!stored?.contentSha256) return undefined;
    return {
      version: mainLine.version,
      sha256: stored.contentSha256,
      bundle: AppBundle.assert(JSON.parse(stored.content)),
    };
  }

  // The project's saved app: the tip of its app repository's main, which every write of the app
  // lands on, or while main holds no app, its main-line version; undefined while there is none.
  async function savedApp(grant: ProjectGrant) {
    const main = await appRepository.main(grant.projectId);
    if (!main?.app) return filedApp(grant.tenantId);
    return { commit: main.commit, bundle: main.app.bundle };
  }

  // The app a download or an export's build/ carries: the filed version named, else the saved app;
  // its bundle, the name of its version, and the version as a check records it.
  async function appCopy(grant: ProjectGrant, version?: number) {
    if (version === undefined) {
      const saved = await savedApp(grant);
      if (!saved) return undefined;
      return {
        name:
          "commit" in saved ? saved.commit.slice(0, 7) : `v${saved.version}`,
        version: savedAppVersion(saved),
        bundle: saved.bundle,
      };
    }
    const [latest] = (
      await listArtifacts(db, grant.tenantId, { kind: "app", limit: 1 })
    ).rows;
    const stored = latest && (await getArtifactVersion(db, latest.id, version));
    if (!latest || !stored?.contentSha256)
      throw new RequestError(404, "app_not_filed", { version });
    return {
      name: `v${version}`,
      version: `v${version}`,
      bundle: AppBundle.assert(parseJson(stored.content)),
    };
  }

  // The project's current files: a coder's workspace while it builds, read where it lies, else
  // the saved app; undefined while the project has no app files at all.
  async function appSource(grant: ProjectGrant) {
    for (const { dir } of await roleRuns(grant, writesCode, true))
      if (await workspaceHoldsApp(dir)) {
        const login = await readDemoLogin(dir);
        return {
          key: dir,
          source: { dir },
          shown: {
            source: "builder",
            ...(login ? { demoLogin: login } : {}),
          } as const,
        };
      }
    const saved = await savedApp(grant);
    if (!saved) return undefined;
    const login = demoLogin(saved.bundle.files);
    return {
      key: "commit" in saved ? saved.commit : saved.sha256,
      source: saved.bundle,
      shown: {
        ...("commit" in saved
          ? ({ source: "repository", commit: saved.commit } as const)
          : ({ source: "filed", version: saved.version } as const)),
        ...(login ? { demoLogin: login } : {}),
      },
    };
  }

  // The project's current files and how its stack.run starts them, or the app's state when there
  // are none to run. A project with no stack.run, such as a command-line tool, serves nothing here.
  async function runnableApp(
    grant: ProjectGrant,
  ): Promise<
    | { app: NonNullable<Awaited<ReturnType<typeof appSource>>>; run: AppRun }
    | { readonly state: "not_built" }
  > {
    const run = declaredRun(await readStoredValues(rawDB, grant.projectId));
    if (!run) throw new RequestError(409, "no_web_app");
    if (run instanceof type.errors)
      throw new RequestError(409, "invalid_stack_run", { issues: run });
    if (!liveApps) throw new RequestError(503, "live_app_unavailable");
    const current = await appSource(grant);
    if (current) return { app: current, run };
    liveApps.runner.stop(grant.projectId);
    return { state: "not_built" } as const;
  }

  function liveAppState(
    routeTenantId: string,
    projectId: string,
    shown: Pick<LiveApp, "source" | "version" | "commit" | "demoLogin">,
  ): LiveApp {
    const { proxy, runner } = liveApps!;
    const run = runner.state(projectId);
    if (run?.state !== "running") proxy.withdraw(projectId);
    if (!run) return { state: "stopped", ...shown };
    if (run.state !== "running") return { ...run, ...shown };
    // With every port of a configured range in use, the app runs but cannot be shown.
    try {
      return {
        state: "running",
        ...shown,
        url: proxy.expose({ tenantId: routeTenantId, projectId }, run.url),
      };
    } catch (error) {
      log.warn("Exposing the live app failed", requestErrorMetadata(error));
      return {
        state: "failed",
        error: error instanceof Error ? error.message : String(error),
        ...shown,
      };
    }
  }

  // The filed design a concept's look lives in, at its latest version, with the look the person
  // saved: its option, titled with its label, or without a concept the design itself. Its files are
  // read only when asked for.
  async function filedDesign(tenantId: string, concept: string | undefined) {
    const kind = concept === undefined ? "design" : "design_option";
    const [filed] = (
      await listArtifacts(db, tenantId, { kind, limit: MAX_LIST_LIMIT })
    ).rows.filter(
      (row) =>
        row.contentSha256 && (concept === undefined || row.title === concept),
    );
    if (!filed) return undefined;
    return {
      artifactId: filed.id,
      version: filed.version,
      kind,
      title: filed.title,
      async files() {
        const stored = await getArtifactVersion(db, filed.id, filed.version);
        if (!stored) throw new RequestError(409, "invalid_design");
        const bundle = DesignBundle(parseJson(stored.content));
        if (bundle instanceof type.errors)
          throw new RequestError(409, "invalid_design", { issues: bundle });
        return bundle.files;
      },
    };
  }

  async function inTokenSetInUse(
    grant: ProjectGrant,
    files: Record<string, string>,
  ) {
    const styles = files[DESIGN_STYLES];
    const names = CATALOG.design?.tokens;
    if (styles === undefined || names === undefined) return files;
    const values = await readStoredValues(rawDB, grant.projectId);
    return {
      ...files,
      [DESIGN_STYLES]: continueTokenSet(styles, values, names),
    };
  }

  // When the store wrote this version; the page before version + 1 opens on it.
  async function filedAt(artifactId: string, version: number) {
    const [row] = (
      await listArtifactVersions(db, artifactId, {
        cursor: version + 1,
        limit: 1,
      })
    ).versions;
    if (row?.version !== version)
      throw new RequestError(404, "artifact_not_found", {
        artifactId,
        version,
      });
    return row.createdAt;
  }

  // The draft the newest designer run of the concept, other than skip, left in its slot's
  // workspace, read with read: while the run is live, or once it ended unless the concept's design
  // was filed since, for the person may have saved a look on it. Undefined when the filed design
  // stands instead.
  async function standingDesignDraft(
    grant: ProjectGrant,
    concept: string | undefined,
    read: (workspace: string) => Promise<Record<string, string> | undefined>,
    skip?: string,
  ) {
    const [newest] = (await roleRuns(grant, designs, false)).filter(
      (run) => run.runId !== skip && (run.concept ?? undefined) === concept,
    );
    if (!newest) return undefined;
    const left = await read(newest.dir);
    if (left === undefined || isLive(newest.record.status)) return left;
    const filed = await filedDesign(grant.tenantId, concept);
    if (!filed) return left;
    const { endedAt } = newest.record;
    return endedAt &&
      Date.parse(await filedAt(filed.artifactId, filed.version)) <=
        Date.parse(endedAt)
      ? left
      : undefined;
  }

  // Tokens written into the design's styles.css :root wherever the design lives: the live
  // designer's workspace for the concept, and the filed design's next version; then the coordinator
  // and that designer are told.
  async function writeDesignTokens(
    grant: ProjectGrant,
    tokens: Readonly<Record<string, string>>,
    concept: string | undefined,
  ): Promise<DesignTweaksReceipt> {
    let designer: { runId: string; role: string } | undefined;
    for (const workspace of await roleRuns(grant, designs, true)) {
      if ((workspace.concept ?? undefined) !== concept) continue;
      if ((await readDesignDraft(workspace.dir)) === undefined) continue;
      await editDesignStyles(workspace.dir, (css) =>
        setThemeTokens(css, tokens),
      );
      designer = workspace;
      break;
    }
    let artifact: ArtifactRef | undefined;
    const filed = await filedDesign(grant.tenantId, concept);
    if (!filed && designer === undefined)
      throw new RequestError(404, "design_not_found");
    if (filed) {
      const bundle = await filed.files();
      const files = {
        ...bundle,
        [DESIGN_STYLES]: setThemeTokens(bundle[DESIGN_STYLES] ?? "", tokens),
      };
      const written = await writeArtifactVersion(db, {
        scope: scopeOf(grant),
        artifactId: filed.artifactId,
        title: filed.title,
        content: JSON.stringify({ files }),
      });
      artifact = {
        artifactId: written.artifactId,
        kind: filed.kind,
        version: written.version,
        sha256: written.contentSha256!,
      };
    }
    const updated: DesignTweaksReceipt["updated"] = [
      ...(designer === undefined ? [] : ["workspace" as const]),
      ...(artifact ? ["version" as const] : []),
    ];
    const notified: DesignTweaksReceipt["notified"] = [];
    const { caller, projectId } = grant;
    if (
      await projectRuns.tell(
        caller,
        projectId,
        coordinatorTweaksNote(tokens, updated),
      )
    )
      notified.push(COORDINATOR.name);
    if (designer) {
      await projectRuns.mail(
        caller,
        projectId,
        designer.runId,
        designerTweaksNote(tokens),
      );
      notified.push(designer.role);
    }
    return { updated, ...(artifact ? { artifact } : {}), notified };
  }

  // A chosen design option's content is filed as the design, approved by the chooser: the person,
  // or Builder for the designer's run when approvals are left to Builder. The other concepts'
  // designers would file options nobody compares and hold their slots, so they stop.
  async function fileChosenDesign(
    grant: ProjectGrant,
    approvedByUserId: string,
    concept: string,
    content: string,
  ): Promise<ArtifactRef> {
    const [existing] = (
      await listArtifacts(db, grant.tenantId, { kind: "design", limit: 1 })
    ).rows;
    const written = existing
      ? await writeArtifactVersion(db, {
          scope: scopeOf(grant),
          artifactId: existing.id,
          title: concept,
          content,
        })
      : await db.transaction((tx) =>
          createArtifact(tx, {
            scope: scopeOf(grant),
            ownerPrincipalId: ownerOf(grant),
            kind: "design",
            title: concept,
            content,
            source: { origin: "manual" },
          }),
        );
    const design: ArtifactRef = {
      artifactId: "artifactId" in written ? written.artifactId : written.id,
      kind: "design",
      version: written.version,
      sha256: written.contentSha256!,
    };
    await rawDB.insert(artifactApproval).values({
      ...design,
      tenantId: grant.tenantId,
      projectId: grant.projectId,
      approvedByUserId,
    });
    // The other concepts' designers: every designer run of the project started for another concept.
    const others = (
      await rawDB
        .select({ runId: runAction.runId, concept: runAction.concept })
        .from(runAction)
        .where(eq(runAction.projectId, grant.projectId))
    ).filter((row) => row.concept !== null && row.concept !== concept);
    if (others.length > 0) {
      const actor = await grant.runActor();
      const live = await projectRecords(runs, actor, grant.projectId, true);
      await Promise.allSettled(
        others
          .filter(({ runId }) => live.has(runId))
          .map(({ runId }) =>
            runs.cancel(actor, runId, "design_concept_not_picked"),
          ),
      );
    }
    return design;
  }

  // The person who handed approvals to Builder: the one who saved the project's preferences. With
  // approvals left to Builder nobody is asked to pick a design, so a concept's option is chosen as
  // it is filed, approved in the name of the coordinator run's person. Whether the write was so
  // chosen.
  async function chosenByBuilder(
    grant: ProjectGrant,
    written: { kind: string; content: string },
    concept: string | undefined,
  ) {
    if (written.kind !== "design_option" || !concept) return false;
    const settings = await loadSettings(rawDB, grant.tenantId, grant.projectId);
    if (!agentDecidesApprovals(settings.preferences.value)) return false;
    const approver = await runPerson(grant);
    if (approver === undefined) return false;
    await fileChosenDesign(grant, approver, concept, written.content);
    return true;
  }

  // The person on whose behalf the calling run works: its root run's principal, which Core keeps
  // as the person's id; undefined for a run the hub started on no one's behalf.
  async function runPerson(grant: ProjectGrant) {
    if (!grant.run) return undefined;
    const actor = await grant.runActor();
    const record = await runs.status(actor, grant.run.runId);
    const root =
      record.rootRunId === record.runId
        ? record
        : await runs.status(actor, record.rootRunId);
    const principal = root.principal ?? record.principal;
    return principal === HOST_PRINCIPAL ? undefined : principal;
  }

  // The concept of the designer run writing: the one its start was recorded with.
  async function runConcept(grant: ProjectGrant) {
    if (!grant.run) return undefined;
    const [row] = await rawDB
      .select({ concept: runAction.concept })
      .from(runAction)
      .where(eq(runAction.runId, grant.run.runId));
    return row?.concept ?? undefined;
  }

  // A run writes the app only as a coder: its tools hold no app write, and its workspace files the
  // app only when its check passes. A person's write is an import.
  function appWriteMetadata(grant: ProjectGrant, content: string) {
    const bytes = Buffer.byteLength(content);
    if (!grant.run)
      return AppVersionMetadata.assert({ source: "import", bytes });
    if (grant.run.role?.writesCode !== true)
      throw new RequestError(403, "app_write_not_coder");
    return AppVersionMetadata.assert({
      source: "check",
      runId: grant.run.runId,
      bytes,
    });
  }

  // Resolves filedAt and the newest plan-step version in one pass over version history.
  async function versionFiling(
    artifactId: string,
    version: number,
    stepAuthors: ReadonlyMap<string, string>,
  ): Promise<{
    filedAt: string;
    writtenFor?: ArtifactListItem["writtenFor"];
  }> {
    const filters: { cursor: number; limit?: number } = {
      cursor: version + 1,
    };
    if (stepAuthors.size === 0) filters.limit = 1;
    let filed: string | undefined;
    let writtenFor: ArtifactListItem["writtenFor"];
    for await (const entry of everyVersion(db, artifactId, filters)) {
      if (filed === undefined) {
        if (entry.version !== version) break;
        filed = entry.createdAt;
      }
      const step = stepAuthors.get(entry.authorId);
      if (step !== undefined) {
        writtenFor = { step, version: entry.version, at: entry.createdAt };
        break;
      }
      if (stepAuthors.size === 0) break;
    }
    if (filed === undefined)
      throw new RequestError(404, "artifact_not_found", {
        artifactId,
        version,
      });
    if (writtenFor === undefined) return { filedAt: filed };
    return { filedAt: filed, writtenFor };
  }

  // A person's own decision: who they are, or a refusal for any other caller.
  function personOnly(grant: ProjectGrant, code: string) {
    if (grant.caller.kind !== "person") throw new RequestError(403, code);
    return grant.caller.id;
  }

  const service = {
    // The project's filed documents, each with the version the person approved, and the person's
    // preferences for how they want to work.
    async documents(
      caller: Actor,
      projectId: string,
    ): Promise<Pick<ArtifactList, "artifacts" | "preferences">> {
      const grant = await authorized(grants, caller, projectId, "read");
      const { rows } = await listArtifacts(db, grant.tenantId, {
        limit: MAX_LIST_LIMIT,
      });
      // A version a run wrote for a plan step is that step's: its author is the run.
      const stepAuthors = new Map<string, string>();
      for (const entry of await rawDB
        .select({ runId: runAction.runId, step: runAction.planStep })
        .from(runAction)
        .where(
          and(
            eq(runAction.projectId, projectId),
            isNotNull(runAction.planStep),
          ),
        ))
        if (entry.step !== null)
          stepAuthors.set(
            actorKey({ kind: "run", id: entry.runId }),
            entry.step,
          );
      const artifacts: ArtifactListItem[] = [];
      for (const row of rows) {
        if (!row.contentSha256) continue;
        const approved = await approvedVersion(db, grant.tenantId, row.id);
        // When the person approved it.
        let record: { at: Date } | undefined;
        if (approved !== undefined) {
          const [found] = await rawDB
            .select({ at: artifactApproval.createdAt })
            .from(artifactApproval)
            .where(
              and(
                eq(artifactApproval.artifactId, row.id),
                eq(artifactApproval.version, approved),
              ),
            );
          record = found;
        }
        const openQuestionCount = openQuestionsOf(row.metadata).length;
        const filing = await versionFiling(row.id, row.version, stepAuthors);
        const item: ArtifactListItem = {
          artifactId: row.id,
          kind: row.kind,
          title: row.title,
          version: row.version,
          sha256: row.contentSha256,
          filedAt: filing.filedAt,
        };
        if (approved !== undefined) item.approvedVersion = approved;
        if (record !== undefined) item.approvedAt = record.at.toISOString();
        if (openQuestionCount > 0) item.openQuestionCount = openQuestionCount;
        if (filing.writtenFor !== undefined)
          item.writtenFor = filing.writtenFor;
        artifacts.push(item);
      }
      const settings = await loadSettings(rawDB, grant.tenantId, projectId);
      return {
        artifacts,
        preferences: resolvePreferences(settings.preferences.value),
      };
    },

    // The documents with the runs that work on them, as the coordinator decides from them.
    async list(caller: Actor, projectId: string): Promise<ArtifactList> {
      const grant = await authorized(grants, caller, projectId, "read");
      const { artifacts, preferences } = await service.documents(
        caller,
        projectId,
      );
      const { inFlight, failed } = await projectRuns.inFlight(
        caller,
        projectId,
      );
      return {
        artifacts,
        inFlight,
        failed,
        awaitingApproval: awaitingApproval(artifacts, preferences).map(
          (item) => item.kind,
        ),
        appBuilt: await appBuilt(db, grant.tenantId),
        preferences,
        preferenceGuidance: preferenceGuidance(
          preferences,
          runRole(COORDINATOR.name),
        ),
      };
    },

    // The draft a design dispatched again continues from instead of starting over: the one an
    // earlier designer run of the calling run's concept left, else the filed design.
    async previousDesignDraft(
      caller: Actor,
      projectId: string,
    ): Promise<DesignDraft> {
      const grant = await authorized(grants, caller, projectId, "read");
      if (!grant.run) throw new RequestError(403, "not_a_designer_run");
      const concept = await runConcept(grant);
      const left = await standingDesignDraft(
        grant,
        concept,
        readDesignBundle,
        grant.run.runId,
      );
      const filed = await filedDesign(grant.tenantId, concept);
      // The refusal comes before this run writes a draft, so the concept's next designer finds none
      // from it and starts from what stands without one.
      if (left !== undefined) {
        let fallback = "the design starter";
        if (filed) fallback = "the filed design";
        return designDraftOf(
          await inTokenSetInUse(grant, left),
          `This design run cannot continue it; a new design task for this concept starts from ${fallback} instead.`,
        );
      }
      if (filed)
        return designDraftOf(await inTokenSetInUse(grant, await filed.files()));
      throw new RequestError(404, "design_draft_not_found");
    },

    // The sample design the calling design run's workspace starts from.
    async runDesignTheme(caller: Actor, projectId: string) {
      const grant = await authorized(grants, caller, projectId, "read");
      const concept = await runConcept(grant);
      if (concept === undefined)
        throw new RequestError(404, "design_theme_not_found");
      const files = startingDesign(
        concept,
        await readStoredValues(rawDB, projectId),
      );
      if (!files) throw new RequestError(404, "design_theme_not_found");
      return { files };
    },

    // Without a concept, the draft of the designer working on the design itself.
    async designDraft(
      caller: Actor,
      projectId: string,
      concept?: string,
    ): Promise<DesignDraft> {
      const grant = await authorized(grants, caller, projectId, "read");
      const files = await standingDesignDraft(grant, concept, readDesignDraft);
      if (files === undefined)
        throw new RequestError(404, "design_draft_not_found");
      return designDraftOf(files);
    },

    // What project values are read from: the filed design at its latest version, with the look
    // the person saved, the project's plain store, and the files attached, which a file value names.
    async projectState(
      caller: Actor,
      projectId: string,
    ): Promise<ProjectState> {
      const grant = await authorized(grants, caller, projectId, "read");
      const stored = await readStoredValues(rawDB, projectId);
      const filed = await filedDesign(grant.tenantId, undefined);
      const { rows: materials } = await listArtifacts(db, grant.tenantId, {
        kind: MATERIAL_KIND,
        limit: MAX_LIST_LIMIT,
      });
      return {
        styles: filed && (await filed.files())[DESIGN_STYLES],
        stored,
        materials: materials.map((material) => ({
          artifactId: material.id,
          name: material.title,
        })),
      };
    },

    // The person's saved look tokens, written deterministically wherever the design lives: the
    // live designer's styles.css and the filed design's next version, both when both exist, so
    // what the person sees is never stale. A save is never an approval, so no approval is
    // recorded and the approved version stays where it was.
    async saveDesignTweaks(
      caller: Actor,
      projectId: string,
      raw: unknown,
    ): Promise<DesignTweaksReceipt> {
      const input = DesignTweaks(raw);
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_design_tweaks", {
          issues: input,
        });
      const grant = await authorized(grants, caller, projectId, "manage");
      return writeDesignTokens(grant, input.tokens, input.concept);
    },

    // Project values whose home is the design's styles, as their tokens, written as the person's
    // tweaks are, to the filed design.
    async saveStyleTokens(
      caller: Actor,
      projectId: string,
      tokens: Readonly<Record<string, string>>,
    ): Promise<DesignTweaksReceipt> {
      const grant = await authorized(grants, caller, projectId, "manage");
      return writeDesignTokens(grant, tokens, undefined);
    },

    // What the coordinator's model reads, by the inputs its model declares.
    async acceptedMaterials(
      caller: Actor,
      projectId: string,
    ): Promise<AcceptedMaterials> {
      await authorized(grants, caller, projectId, "read");
      return acceptedMaterials(await options.coordinatorInputs(projectId));
    },

    // Each attached file is filed as a material and sent to the coordinator, whose model reads it
    // as an attachment.
    async attachMaterials(
      caller: Actor,
      projectId: string,
      files: readonly File[],
      message: string,
    ): Promise<MaterialReceipt> {
      const grant = await authorized(grants, caller, projectId, "manage");
      if (!(await grant.mayWrite(MATERIAL_KIND)))
        throw new RequestError(403, "artifact_write_refused", {
          kind: MATERIAL_KIND,
        });
      if (files.length === 0) throw new RequestError(400, "material_missing");
      const inputs = await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          mimeType: materialMimeType(file),
          data: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      const refusal = materialsRefusal(inputs);
      if (refusal) throw new RequestError(400, refusal.code, refusal);
      const { mimeTypes } = await service.acceptedMaterials(caller, projectId);
      const refused = inputs.find(
        (input) => !mimeTypes.includes(input.mimeType),
      );
      if (refused)
        throw new RequestError(400, "material_type_not_accepted", {
          name: refused.name,
          mimeType: refused.mimeType,
          accepted: mimeTypes,
        });
      const coordinator = await projectRuns.coordinator(caller, projectId);
      if (!coordinator) throw new RequestError(409, "coordinator_not_running");
      const materials: ArtifactRef[] = [];
      for (const input of inputs) {
        const { artifact } = await findOrVersionArtifact(db, {
          scope: scopeOf(grant),
          ownerPrincipalId: ownerOf(grant),
          kind: MATERIAL_KIND,
          title: input.name,
          content: materialContent(input.mimeType, input.data),
          source: { origin: "manual" },
        });
        materials.push({
          artifactId: artifact.id,
          kind: artifact.kind,
          version: artifact.version,
          sha256: artifact.contentSha256!,
        });
      }
      await projectRuns.mail(
        caller,
        projectId,
        coordinator,
        message.trim() || materialsNote(inputs.map((input) => input.name)),
        inputs.map((input) => ({
          name: input.name,
          mediaType: input.mimeType,
          bytes: input.data,
        })),
      );
      return { materials };
    },

    // A material the person takes back: the coordinator, when one runs, is told first, so a note
    // that cannot be sent leaves the material in place for another try; then it is archived, so
    // every list leaves it out while its versions stay.
    async removeMaterial(
      caller: Actor,
      projectId: string,
      artifactId: string,
    ): Promise<MaterialRemovedReceipt> {
      const grant = await authorized(grants, caller, projectId, "manage");
      if (!(await grant.mayWrite(MATERIAL_KIND)))
        throw new RequestError(403, "artifact_write_refused", {
          kind: MATERIAL_KIND,
        });
      const row = isUuid(artifactId)
        ? await getArtifact(db, artifactId)
        : undefined;
      if (!row || row.tenantId !== grant.tenantId || row.kind !== MATERIAL_KIND)
        throw new RequestError(404, "material_not_found", { artifactId });
      if (row.archivedAt !== null)
        return { artifactId: row.id, title: row.title, told: false };
      const told = await projectRuns.tell(
        caller,
        projectId,
        materialRemovedNote(row.title),
      );
      await archiveArtifact(db, row);
      return { artifactId: row.id, title: row.title, told };
    },

    // An imported document with no kind of its own, filed as a material without a message: the
    // import's opening message names it to the coordinator.
    async fileMaterial(
      caller: Actor,
      projectId: string,
      input: ProjectExportMaterial,
    ): Promise<ArtifactRef> {
      const material = ProjectExportMaterial(input);
      if (material instanceof type.errors)
        throw new RequestError(400, "invalid_material", {
          issues: material,
        });
      const grant = await authorized(grants, caller, projectId, "manage");
      if (!(await grant.mayWrite(MATERIAL_KIND)))
        throw new RequestError(403, "artifact_write_refused", {
          kind: MATERIAL_KIND,
        });
      const { artifact } = await findOrVersionArtifact(db, {
        scope: scopeOf(grant),
        ownerPrincipalId: ownerOf(grant),
        kind: MATERIAL_KIND,
        ...material,
        source: { origin: "manual" },
      });
      return {
        artifactId: artifact.id,
        kind: artifact.kind,
        version: artifact.version,
        sha256: artifact.contentSha256!,
      };
    },

    // routeTenantId is the tenant the caller named, so the app's origin checks each request
    // against the same project route the person reads. Reading never starts the app.
    async liveApp(
      caller: Actor,
      routeTenantId: string,
      projectId: string,
    ): Promise<LiveApp> {
      const grant = await authorized(grants, caller, projectId, "read");
      const current = await runnableApp(grant);
      if (!("app" in current)) return current;
      return liveAppState(routeTenantId, projectId, current.app.shown);
    },

    // The project is open: its app runs from the project's current files until no one has had it
    // open for a short while, and a person who comes back starts it again.
    async keepLiveApp(
      caller: Actor,
      routeTenantId: string,
      projectId: string,
    ): Promise<LiveApp> {
      const grant = await authorized(grants, caller, projectId, "read");
      const current = await runnableApp(grant);
      if (!("app" in current)) return current;
      await liveApps!.runner.keepAlive(projectId, current.app, current.run);
      return liveAppState(routeTenantId, projectId, current.app.shown);
    },

    // The project's saved app, never a coder's work in progress: the commit at the tip of its app
    // repository's main, or its main-line filed version; undefined while it has none.
    async savedApp(caller: Actor, projectId: string) {
      return savedApp(await authorized(grants, caller, projectId, "read"));
    },

    // The saved app to build. A build runs the app's own commands for up to five minutes and takes
    // the project's only command slot, so a person must manage the project to build it. A run
    // started for one of the project's actions needs only read access.
    async appToBuild(caller: Actor, projectId: string) {
      const grant = await authorized(grants, caller, projectId, "read");
      if (grant.run?.plugin === undefined && !(await grant.may("manage")))
        throw new RequestError(403, "forbidden");
      return savedApp(grant);
    },

    // Saves the calling run's files into the folder its action can write to in the saved app. A
    // code-writing run that is working pushes only on top of the main it started from, so nothing
    // is written under it.
    async saveAppFolder(
      caller: Actor,
      projectId: string,
      folder: string,
      files: Readonly<Record<string, string>>,
    ) {
      const grant = await authorized(grants, caller, projectId, "read");
      if ((await roleRuns(grant, writesCode, true)).length > 0)
        throw new RequestError(409, "app_being_written");
      const version = await appRepository.saveFolder(projectId, folder, files);
      if (version === undefined) throw new RequestError(404, "app_not_filed");
      return { version };
    },

    async acceptance(
      caller: Actor,
      projectId: string,
    ): Promise<AcceptanceChecklist> {
      const grant = await authorized(grants, caller, projectId, "read");
      for (const { dir } of await roleRuns(grant, writesCode, true)) {
        const markdown = await readAcceptance(dir);
        if (markdown !== undefined) return { markdown };
      }
      // Once the coder ends, the checklist is the one saved with the app.
      const saved = await savedApp(grant);
      const markdown = saved?.bundle.files["ACCEPTANCE.md"];
      if (markdown !== undefined) return { markdown };
      throw new RequestError(404, "acceptance_not_found");
    },

    // The user manual as the coder keeps it, with the pictures check-app saved; once the coder
    // ends, the one saved with the app, whose pictures the bundle carries as binaries.
    async manual(caller: Actor, projectId: string): Promise<UserManual> {
      const grant = await authorized(grants, caller, projectId, "read");
      for (const { dir } of await roleRuns(grant, writesCode, true)) {
        const manual = await readUserManual(dir);
        if (manual !== undefined) return manual;
      }
      const saved = await savedApp(grant);
      const markdown = saved?.bundle.files["docs/USER-MANUAL.md"];
      if (saved !== undefined && markdown !== undefined)
        return {
          markdown,
          pictures: manualPictures(markdown, (ref) => {
            const data = saved.bundle.binary?.[`docs/${ref}`];
            return data === undefined ? undefined : Buffer.from(data, "base64");
          }),
        };
      throw new RequestError(404, "manual_not_found");
    },

    async read(
      caller: Actor,
      projectId: string,
      raw: unknown,
    ): Promise<ArtifactContent> {
      const input = ArtifactRead(raw);
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_artifact_read", {
          issues: input,
        });
      const grant = await authorized(grants, caller, projectId, "read");
      const pinned = input.artifactId?.match(PINNED_REF);
      const version = pinned ? Number(pinned[2]) : input.version;
      const byKind =
        input.kind ??
        (input.artifactId && !pinned && !isUuid(input.artifactId)
          ? input.artifactId
          : undefined);
      const named =
        pinned || !byKind
          ? undefined
          : await documentOfKind(db, grant.tenantId, byKind);
      const artifactId = pinned?.[1] ?? named?.id ?? input.artifactId;
      if (!artifactId)
        throw new RequestError(404, "artifact_not_found", {
          hint: "call read_artifact with no arguments to list artifactIds and kinds",
        });
      const row = isUuid(artifactId)
        ? await getArtifact(db, artifactId)
        : undefined;
      if (!row || row.tenantId !== grant.tenantId || row.archivedAt !== null)
        throw new RequestError(404, "artifact_not_found", { artifactId });
      // The app by its kind is the main line; snapshots are read by their version.
      const resolved =
        version ??
        (named?.kind === "app"
          ? (await mainLineVersion(artifactId))?.version
          : row.version);
      if (resolved === undefined)
        throw new RequestError(404, "artifact_not_found", {
          hint: "no app version has been filed by a passing check or an import yet",
        });
      const stored = await getArtifactVersion(db, artifactId, resolved);
      if (!stored?.contentSha256)
        throw new RequestError(404, "artifact_not_found", {
          artifactId,
          version,
        });
      if (pinned && stored.contentSha256 !== pinned[3]!.toLowerCase())
        throw new RequestError(409, "artifact_hash_mismatch", {
          artifactId,
          version,
        });
      const { openQuestions = [], approaches } = documentMetadataOf(
        stored.metadata,
      );
      return {
        artifactId,
        kind: row.kind,
        title: stored.title,
        version: stored.version,
        sha256: stored.contentSha256,
        filedAt: await filedAt(artifactId, stored.version),
        content: stored.content,
        ...(openQuestions.length ? { openQuestions } : {}),
        ...(approaches ? { approaches } : {}),
      };
    },

    // One artifact per kind per project, written at its next version. The hub assigns ids and
    // versions; the caller names only the kind.
    async write(
      caller: Actor,
      projectId: string,
      raw: unknown,
    ): Promise<{ artifact: ArtifactRef; designChosen?: true }> {
      const input = ArtifactKindWrite(raw);
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_artifact_write", {
          issues: input,
        });
      const bundled = validateArtifactWriteContent(input);
      const grant = await authorized(grants, caller, projectId, "read");
      if (!(await grant.mayWrite(input.kind)))
        throw new RequestError(403, "artifact_write_refused", {
          kind: input.kind,
        });
      if (input.kind === "approval_package") {
        const settings = await loadSettings(rawDB, grant.tenantId, projectId);
        const preferences = resolvePreferences(settings.preferences.value);
        // A run files packages only for the assignment its start kept as the run's record.
        const sealed = grant.run
          ? sealedAssignment(grant.run.runId, grant.run.record)
          : undefined;
        await validateApprovalPackage(
          input.content,
          readProjectPackageSource(
            db,
            grant.tenantId,
            async (artifactId, kind, version) => {
              if (kind !== "design" && agentDecidesApprovals(preferences))
                return true;
              return (
                (await approvedVersion(db, grant.tenantId, artifactId)) ===
                version
              );
            },
          ),
          sealed,
        );
      }
      // Each document version states its own open questions, so a revision never inherits the ones
      // its answers settled.
      const metadata =
        input.kind === "app"
          ? appWriteMetadata(grant, input.content)
          : bundled
            ? undefined
            : {
                openQuestions: input.openQuestions ?? [],
                ...(input.approaches ? { approaches: input.approaches } : {}),
              };
      // A design option belongs to the concept its writing designer run was started for, and the
      // concept's label is its title, so each concept keeps one option of its own. A concept's
      // designer never files the design itself: the person's pick among the options does, or
      // Builder's when the person handed approvals over.
      const concept =
        input.kind === "design" || input.kind === "design_option"
          ? await runConcept(grant)
          : undefined;
      if (input.kind === "design_option" && !concept)
        throw new RequestError(409, "design_concept_unknown");
      if (input.kind === "design" && concept)
        throw new RequestError(409, "design_concept_option", {
          hint: "this designer works on a design concept; check_design validates and files it",
        });
      const title = concept ?? input.title;
      const [existing] = concept
        ? (
            await listArtifacts(db, grant.tenantId, {
              kind: input.kind,
              limit: MAX_LIST_LIMIT,
            })
          ).rows.filter((row) => row.title === concept)
        : (
            await listArtifacts(db, grant.tenantId, {
              kind: input.kind,
              limit: 1,
            })
          ).rows;
      const unchanged =
        existing &&
        (await unchangedWrite(existing, input.kind, title, input.content));
      if (unchanged) return { artifact: unchanged };
      let artifact: ArtifactRef;
      if (existing) {
        const written = await writeArtifactVersion(db, {
          scope: scopeOf(grant),
          artifactId: existing.id,
          title,
          content: input.content,
          ...(metadata ? { metadata } : {}),
        });
        artifact = {
          artifactId: written.artifactId,
          kind: input.kind,
          version: written.version,
          sha256: written.contentSha256!,
        };
      } else {
        const created = await db.transaction((tx) =>
          createArtifact(tx, {
            scope: scopeOf(grant),
            ownerPrincipalId: ownerOf(grant),
            kind: input.kind,
            title,
            content: input.content,
            source: {
              origin: grant.caller.kind === "person" ? "manual" : "workflow",
            },
            ...(metadata ? { metadata } : {}),
          }),
        );
        artifact = {
          artifactId: created.id,
          kind: created.kind,
          version: created.version,
          sha256: created.contentSha256!,
        };
      }
      if (await chosenByBuilder(grant, input, concept))
        return { artifact, designChosen: true };
      return { artifact };
    },

    async export(caller: Actor, projectId: string): Promise<ProjectExport> {
      const grant = await authorized(grants, caller, projectId, "read");
      const [row] = await rawDB
        .select({ title: project.title })
        .from(project)
        .where(eq(project.id, projectId));
      const { rows } = await listArtifacts(db, grant.tenantId, {
        limit: MAX_LIST_LIMIT,
      });
      const documents = [];
      // Design options are the candidates of one design round; the picked one is the design.
      // Materials are the person's own files, which a document export does not carry.
      for (const artifact of rows) {
        if (
          !artifact.contentSha256 ||
          artifact.kind === "design_option" ||
          artifact.kind === MATERIAL_KIND
        )
          continue;
        const stored = await getArtifactVersion(
          db,
          artifact.id,
          artifact.version,
        );
        if (!stored) continue;
        documents.push({
          kind: artifact.kind,
          title: stored.title,
          content: stored.content,
          approved:
            (await approvedVersion(db, grant.tenantId, artifact.id)) ===
            stored.version,
        });
      }
      return ProjectExport.assert({
        format: "corbits-builder.project",
        version: 1,
        title: row!.title,
        documents,
      });
    },

    // Files the project's latest coder workspace, live or ended, as the next app version whatever
    // its check or approval state, unless the latest version already holds exactly these files.
    async snapshotApp(
      caller: Actor,
      projectId: string,
    ): Promise<AppSnapshotReceipt> {
      const grant = await authorized(grants, caller, projectId, "manage");
      const workspace = await newestCoderWorkspace(grant);
      if ("code" in workspace)
        throw workspace.code === "coder_run_not_found"
          ? new RequestError(404, workspace.code)
          : new RequestError(409, workspace.code, {
              runId: workspace.runId,
              reason: workspace.reason,
            });
      const content = await appContent(workspace.dir);
      const metadata = AppVersionMetadata.assert({
        source: "snapshot",
        runId: workspace.runId,
        bytes: Buffer.byteLength(content),
      });
      const [existing] = (
        await listArtifacts(db, grant.tenantId, { kind: "app", limit: 1 })
      ).rows;
      if (existing) {
        const latest = await getArtifactVersion(
          db,
          existing.id,
          existing.version,
        );
        if (latest?.contentSha256 && latest.content === content)
          return {
            artifact: {
              artifactId: existing.id,
              kind: "app",
              version: existing.version,
              sha256: latest.contentSha256,
            },
            filed: false,
            runId: workspace.runId,
          };
        let written;
        try {
          written = await writeArtifactVersion(db, {
            scope: scopeOf(grant),
            artifactId: existing.id,
            title: "App",
            content,
            metadata,
            expectedVersion: existing.version,
          });
        } catch (error) {
          if (error instanceof VersionConflictError)
            throw new RequestError(409, "app_version_conflict", {
              version: existing.version,
            });
          throw error;
        }
        return {
          artifact: {
            artifactId: written.artifactId,
            kind: "app",
            version: written.version,
            sha256: written.contentSha256!,
          },
          filed: true,
          runId: workspace.runId,
        };
      }
      const created = await db.transaction((tx) =>
        createArtifact(tx, {
          scope: scopeOf(grant),
          ownerPrincipalId: ownerOf(grant),
          kind: "app",
          title: "App",
          content,
          source: { origin: "manual" },
          metadata,
        }),
      );
      return {
        artifact: {
          artifactId: created.id,
          kind: "app",
          version: created.version,
          sha256: created.contentSha256!,
        },
        filed: true,
        runId: workspace.runId,
      };
    },

    // Every filed version of the project's app, newest first, and whether this viewer can
    // snapshot the current code now.
    async appVersions(
      caller: Actor,
      projectId: string,
    ): Promise<AppVersionList> {
      const grant = await authorized(grants, caller, projectId, "read");
      const workspace = (await grant.may("manage"))
        ? await newestCoderWorkspace(grant)
        : ({ ready: false, code: "forbidden" } as const);
      const snapshot: AppSnapshotState =
        "dir" in workspace
          ? { ready: true, runId: workspace.runId }
          : workspace;
      const [app] = (
        await listArtifacts(db, grant.tenantId, { kind: "app", limit: 1 })
      ).rows;
      if (!app) return { versions: [], snapshot };
      const versions: AppVersion[] = [];
      for await (const row of everyVersion(db, app.id)) {
        const recorded = AppVersionMetadata.assert(row.metadata);
        versions.push({
          version: row.version,
          createdAt: row.createdAt,
          source: recorded.source,
          bytes: recorded.bytes,
          ...(recorded.runId ? { runId: recorded.runId } : {}),
        });
      }
      return { versions, snapshot };
    },

    // The saved app's files by path, as a run's tool reads them.
    async appFiles(caller: Actor, projectId: string) {
      const grant = await authorized(grants, caller, projectId, "read");
      const app = await appCopy(grant);
      if (!app) throw new RequestError(404, "app_not_filed");
      const files = new Map<string, Uint8Array>();
      for (const [path, data] of Object.entries(bundleFiles(app.bundle)))
        if (isContainedPath(path))
          files.set(
            path,
            typeof data === "string" ? new TextEncoder().encode(data) : data,
          );
      return { version: String(app.version), files };
    },

    // A filed version of the app as a zip under one directory named after the project, which a
    // person's system opens without other tools; without a version, the current app. Installs,
    // builds and environment files are never filed or versioned.
    async appArchive(caller: Actor, projectId: string, version?: number) {
      const grant = await authorized(grants, caller, projectId, "read");
      const app = await appCopy(grant, version);
      if (!app) throw new RequestError(404, "app_not_filed");
      const name = await archiveName(projectId);
      const entries: ZipEntry[] = [];
      for (const [path, data] of Object.entries(bundleFiles(app.bundle)))
        if (isContainedPath(path))
          entries.push({ path: `${name}/${path}`, data: entryData(data) });
      return {
        filename: `${name}-${app.name}.zip`,
        version: app.version,
        archive: await zip(entries),
      };
    },

    // The project as a zip of the chosen sections, always with project.json, the file import reads;
    // build/ is the filed app version named, else the saved app.
    async exportArchive(
      caller: Actor,
      projectId: string,
      sections: readonly ExportSection[],
      appVersion?: number,
    ) {
      const file = await service.export(caller, projectId);
      const grant = await authorized(grants, caller, projectId, "read");
      const name = await archiveName(projectId);
      const entries: ZipEntry[] = [
        { path: "project.json", data: JSON.stringify(file, null, 2) },
      ];
      const add = (
        directory: string,
        files: Iterable<[string, string | Uint8Array]>,
      ) => {
        for (const [path, data] of files)
          if (isContainedPath(path))
            entries.push({
              path: `${directory}/${path}`,
              data: entryData(data),
            });
      };
      const { rows } = await listArtifacts(db, grant.tenantId, {
        limit: MAX_LIST_LIMIT,
      });
      const materials = new Set<string>();
      const options = new Set<string>();
      for (const artifact of rows) {
        if (!artifact.contentSha256 || artifact.kind === "app") continue;
        const section = exportSection(artifact.kind);
        if (!sections.includes(section)) continue;
        const stored = await getArtifactVersion(
          db,
          artifact.id,
          artifact.version,
        );
        if (!stored) continue;
        if (artifact.kind === MATERIAL_KIND) {
          const data = /^data:[^;,]*;base64,(.*)$/s.exec(stored.content)?.[1];
          entries.push({
            path: `planning/materials/${exportedName(stored.title, "material", materials, "file")}`,
            data:
              data === undefined
                ? stored.content
                : new Uint8Array(Buffer.from(data, "base64")),
          });
        } else if (section === "planning") {
          entries.push({
            path: `planning/${artifact.kind}.md`,
            data: stored.content,
          });
        } else {
          const files = Object.entries(
            DesignBundle.assert(parseJson(stored.content)).files,
          );
          if (artifact.kind === "design") add("design", files);
          else
            add(
              `design/options/${exportedName(stored.title, "option", options, "folder")}`,
              files,
            );
        }
      }
      if (sections.includes(exportSection("app"))) {
        const app = await appCopy(grant, appVersion);
        if (app) add("build", Object.entries(bundleFiles(app.bundle)));
      }
      return { filename: `${name}.zip`, archive: await zip(entries) };
    },

    // A person's answer to a screen approves what it was shown: a document at that version, or a
    // design option, which is chosen as the design. Each must make one of the facts the question
    // allows and still be the newest version, or nothing is recorded.
    async approveShown(
      caller: Actor,
      projectId: string,
      shown: readonly Shown[],
      allowed: readonly Fact[],
    ) {
      const grant = await authorized(grants, caller, projectId, "manage");
      personOnly(grant, "approval_person_only");
      const approvals: ArtifactRef[] = [];
      for (const { artifactId, version } of shown) {
        const row = isUuid(artifactId)
          ? await getArtifact(db, artifactId)
          : undefined;
        if (!row || row.tenantId !== grant.tenantId)
          throw new RequestError(404, "artifact_not_found", { artifactId });
        let fact: Fact | undefined;
        if (row.kind === "design_option") fact = "design_chosen";
        else if (isDocumentKind(row.kind)) fact = `approved:${row.kind}`;
        if (fact === undefined || !allowed.includes(fact))
          throw new RequestError(409, "approval_not_asked", {
            kind: row.kind,
            allowed: allowed.join(", "),
          });
        const [newest] = (
          await listArtifactVersions(db, artifactId, { limit: 1 })
        ).versions;
        const stored = await getArtifactVersion(db, artifactId, version);
        if (!stored?.contentSha256 || newest?.version !== version)
          throw new RequestError(409, "artifact_ref_stale", {
            artifactId,
            version,
          });
        approvals.push({
          artifactId,
          kind: row.kind,
          version,
          sha256: stored.contentSha256,
        });
      }
      for (const ref of approvals) {
        if (ref.kind === "design_option")
          await service.chooseDesign(caller, projectId, {
            artifactId: ref.artifactId,
            version: ref.version,
          });
        else if (
          (await approvedVersion(db, grant.tenantId, ref.artifactId)) !==
          ref.version
        )
          await service.recordApproval(caller, projectId, ref);
      }
    },

    // The person's approval of a document version: one a screen's answer approves, or one an
    // imported project file marks approved.
    async recordApproval(caller: Actor, projectId: string, ref: ArtifactRef) {
      const grant = await authorized(grants, caller, projectId, "manage");
      const approvedByUserId = personOnly(grant, "approval_person_only");
      const stored = await getArtifactVersion(db, ref.artifactId, ref.version);
      if (stored?.contentSha256 !== ref.sha256)
        throw new RequestError(409, "artifact_ref_stale", {
          artifactId: ref.artifactId,
          version: ref.version,
        });
      await rawDB.insert(artifactApproval).values({
        ...ref,
        tenantId: grant.tenantId,
        projectId,
        approvedByUserId,
      });
    },

    // The person's own choice among the filed design options, never the coordinator's: the option
    // at the version they saw is filed as the design, and they approve exactly that design version.
    async chooseDesign(
      caller: Actor,
      projectId: string,
      raw: unknown,
    ): Promise<DesignChoiceReceipt> {
      const input = DesignChoice(raw);
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_design_choice", {
          issues: input,
        });
      const grant = await authorized(grants, caller, projectId, "manage");
      const chooser = personOnly(grant, "design_choice_person_only");
      const option = isUuid(input.artifactId)
        ? await getArtifact(db, input.artifactId)
        : undefined;
      if (
        !option ||
        option.tenantId !== grant.tenantId ||
        option.kind !== "design_option"
      )
        throw new RequestError(404, "design_option_not_found", {
          artifactId: input.artifactId,
        });
      const [newest] = (await listArtifactVersions(db, option.id, { limit: 1 }))
        .versions;
      const stored = await getArtifactVersion(db, option.id, input.version);
      if (!stored || newest?.version !== input.version)
        throw new RequestError(409, "artifact_ref_stale", {
          artifactId: input.artifactId,
          version: input.version,
        });
      const design = await fileChosenDesign(
        grant,
        chooser,
        stored.title,
        stored.content,
      );
      await projectRuns.tell(
        caller,
        projectId,
        designChosenNote(stored.title, design.version),
      );
      return { design, concept: stored.title };
    },

    async packageZip(
      caller: Actor,
      projectId: string,
      version: number,
      reviewer?: { name?: string; persona?: string },
    ): Promise<{ filename: string; archive: Uint8Array<ArrayBuffer> }> {
      const grant = await authorized(grants, caller, projectId, "read");
      const [projectRow] = await rawDB
        .select({ title: project.title })
        .from(project)
        .where(eq(project.id, projectId));
      if (!projectRow) throw new RequestError(404, "project_not_found");
      const [pkg] = (
        await listArtifacts(db, grant.tenantId, {
          kind: APPROVAL_PACKAGE_KIND,
          limit: 1,
        })
      ).rows;
      if (!pkg) throw new RequestError(404, "package_not_found", { version });
      const stored = await getArtifactVersion(db, pkg.id, version);
      if (!stored?.contentSha256)
        throw new RequestError(404, "package_not_found", { version });
      const bundle = parseApprovalPackageBundle(stored.content);
      const projectDocuments: PackageDocument[] = [];
      for (const source of bundle.manifest.sources) {
        if (EXCLUDED_PACKAGE_SOURCE_KINDS.has(source.kind)) continue;
        const row = await getArtifact(db, source.artifactId);
        if (!row || row.tenantId !== grant.tenantId) continue;
        const docVersion = await getArtifactVersion(
          db,
          source.artifactId,
          source.version,
        );
        if (docVersion?.contentSha256)
          projectDocuments.push({
            kind: row.kind,
            title: docVersion.title,
            version: docVersion.version,
            sha256: docVersion.contentSha256,
            content: docVersion.content,
          });
      }
      const reviewerName = reviewer?.name?.trim();
      const recipient =
        reviewerName !== undefined && reviewerName !== ""
          ? { name: reviewerName, persona: reviewer?.persona?.trim() ?? "" }
          : undefined;
      const { filename, entries } = assembleApprovalPackage(
        {
          projectTitle: projectRow.title,
          title: stored.title,
          version: stored.version,
          sha256: stored.contentSha256,
          content: stored.content,
          projectDocuments,
        },
        recipient,
      );
      return { filename, archive: await zip(entries) };
    },
  };
  return service;
}

export type ArtifactService = ReturnType<typeof createArtifactService>;
