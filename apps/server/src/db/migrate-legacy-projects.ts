import { constants } from "node:fs";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { bundleFiles } from "@corbits-builder/schemas/app-files";
import { AppBundle } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import { Project, projectRoot } from "../projects/project.ts";
import { Plan } from "../projects/project-types.ts";
import { db } from "./db.ts";
import type { ProjectRecord, Store } from "./store.ts";

const LegacyProjectRow = type({
  id: "string > 0",
  tenant_id: "string > 0",
  "workspace_tenant_id?": "string | null",
  title: "string",
  "status?": "string | null",
  "version_of_project_id?": "string | null",
  "shipped_at?": "unknown",
  "archived_at?": "unknown",
  "following?": "unknown",
  "values?": "unknown",
  "plan?": "unknown",
  "created_at?": "unknown",
  "updated_at?": "unknown",
});

type LegacyProject = typeof LegacyProjectRow.infer;

const LegacyArtifactRow = type({
  id: "string > 0",
  kind: "string > 0",
  title: "string",
  content: "string",
});

export type LegacyProjectMigrationResult = {
  projectsMigrated: number;
  artifactsImported: number;
  filesImported: number;
};

export type LegacyProjectMigrationOptions = {
  legacyDataDirs?: readonly string[];
};

const isErrnoCode = (cause: unknown, code: string) =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === code;

const isContainedPath = (path: string) =>
  path !== "" && !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes("..");

function parseOptionalIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return null;
}

function toIsoTimestamp(value: unknown): string {
  return parseOptionalIso(value) ?? new Date().toISOString();
}

async function relationExists(qualifiedName: string): Promise<boolean> {
  const rows: unknown = await db`select to_regclass(${qualifiedName}) as reg`;
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const first: unknown = rows[0];
  if (typeof first !== "object" || first === null || !("reg" in first)) return false;
  return first.reg !== null && first.reg !== undefined;
}

async function readLegacyProjects(): Promise<LegacyProject[]> {
  if (!(await relationExists("public.project"))) return [];
  const hasTenant = await relationExists("public.tenant");
  const rows: unknown = hasTenant
    ? await db`
        select p.*, t.parent_id as workspace_tenant_id
        from public.project p
        left join public.tenant t on t.id = p.tenant_id
        order by p.created_at asc, p.id asc
      `
    : await db`select p.* from public.project p order by p.created_at asc, p.id asc`;
  if (!Array.isArray(rows)) return [];
  const projects: LegacyProject[] = [];
  for (const row of rows) {
    const parsed = LegacyProjectRow(row);
    if (parsed instanceof type.errors) continue;
    projects.push(parsed);
  }
  return projects;
}

async function readLegacyArtifacts(projectTenantId: string): Promise<(typeof LegacyArtifactRow.infer)[]> {
  if (!(await relationExists("artifacts.artifact"))) return [];
  const rows: unknown = await db`
    select id, kind, title, content
    from artifacts.artifact
    where tenant_id = ${projectTenantId}
      and archived_at is null
    order by created_at desc, id desc
  `;
  if (!Array.isArray(rows)) return [];
  const artifacts: (typeof LegacyArtifactRow.infer)[] = [];
  for (const row of rows) {
    const parsed = LegacyArtifactRow(row);
    if (parsed instanceof type.errors) {
      throw new Error(`Invalid legacy artifact row for tenant ${projectTenantId}: ${parsed.summary}`);
    }
    artifacts.push(parsed);
  }
  return artifacts;
}

async function copyTreeIfMissing(sourceDir: string, targetDir: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(sourceDir, { withFileTypes: true });
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT") || isErrnoCode(cause, "ENOTDIR")) return 0;
    throw cause;
  }
  let copied = 0;
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const sourcePath = join(sourceDir, entry.name);
    const targetPath = join(targetDir, entry.name);
    if (entry.isDirectory()) {
      copied += await copyTreeIfMissing(sourcePath, targetPath);
      continue;
    }
    if (!entry.isFile()) continue;
    await mkdir(dirname(targetPath), { recursive: true });
    try {
      await copyFile(sourcePath, targetPath, constants.COPYFILE_EXCL);
      copied += 1;
    } catch (cause) {
      if (!isErrnoCode(cause, "EEXIST")) throw cause;
    }
  }
  return copied;
}

function parseValidatedAppBundle(content: string, artifactId: string): ReturnType<typeof bundleFiles> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(content);
  } catch (cause) {
    throw new Error(`Legacy app artifact ${artifactId} is not valid JSON.`, { cause });
  }
  const bundle = AppBundle(parsedJson);
  if (bundle instanceof type.errors) {
    throw new Error(`Legacy app artifact ${artifactId} failed AppBundle validation: ${bundle.summary}`);
  }
  return bundleFiles(bundle);
}

async function unpackAppBundleIfMissing(files: ReturnType<typeof bundleFiles>, appDir: string): Promise<number> {
  let written = 0;
  for (const [relativePath, data] of Object.entries(files)) {
    if (!isContainedPath(relativePath)) continue;
    const targetPath = join(appDir, relativePath);
    if (await Bun.file(targetPath).exists()) continue;
    await mkdir(dirname(targetPath), { recursive: true });
    await Bun.write(targetPath, data);
    written += 1;
  }
  return written;
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function importLegacyProjectContent(
  legacy: LegacyProject,
  dataDir: string,
  legacyDataDirs: readonly string[],
): Promise<{ artifactsImported: number; filesImported: number }> {
  // Validate all legacy artifacts and app bundles before writing anything so a broken
  // project is never partially imported or registered as migrated.
  const legacyArtifactsDesc = await readLegacyArtifacts(legacy.tenant_id);
  const validatedBundlesDesc: ReturnType<typeof bundleFiles>[] = [];
  for (const artifact of legacyArtifactsDesc) {
    if (artifact.kind === "app") {
      validatedBundlesDesc.push(parseValidatedAppBundle(artifact.content, artifact.id));
    }
  }

  const root = projectRoot(dataDir, legacy.id);
  const project = await Project.open(legacy.id, root);
  let artifactsImported = 0;
  let filesImported = 0;

  const values = parseJsonValue(legacy.values);
  if (isPlainRecord(values) && Object.keys(values).length > 0) {
    await project.record({ type: "values.saved", values });
  }
  if (Array.isArray(legacy.following)) {
    const handles = legacy.following.filter((item): item is string => typeof item === "string" && item.length > 0);
    if (handles.length > 0) await project.record({ type: "following.set", handles });
  }
  if (legacy.plan !== null && legacy.plan !== undefined) {
    const parsedPlan = Plan(parseJsonValue(legacy.plan));
    if (!(parsedPlan instanceof type.errors)) {
      await project.record({ type: "plan.saved", plan: parsedPlan });
    }
  }

  // Extract only the single latest (created_at desc) authoritative app bundle so
  // historical older bundles never restore deleted files.
  const appDir = join(root, "app");
  let unpackedLatestApp = false;
  for (const files of validatedBundlesDesc) {
    if (!unpackedLatestApp) {
      filesImported += await unpackAppBundleIfMissing(files, appDir);
      unpackedLatestApp = true;
    }
  }

  // File artifacts in chronological order so latest versions carry the highest version numbers.
  for (const artifact of [...legacyArtifactsDesc].reverse()) {
    await project.file({ kind: artifact.kind, title: artifact.title, content: artifact.content });
    artifactsImported += 1;
  }

  const resolvedTarget = resolve(dataDir);
  for (const candidateDir of legacyDataDirs) {
    if (resolve(candidateDir) === resolvedTarget) continue;
    const legacyProjectDir = join(candidateDir, "projects", legacy.id);
    filesImported += await copyTreeIfMissing(join(legacyProjectDir, "app"), appDir);
    filesImported += await copyTreeIfMissing(
      join(legacyProjectDir, "coordinator", "workspace", "inputs"),
      join(root, "coordinator", "workspace", "inputs"),
    );
  }

  return { artifactsImported, filesImported };
}

function buildLegacyProjectRecord(legacy: LegacyProject, titlesById: ReadonlyMap<string, string>): ProjectRecord {
  const archivedAt = parseOptionalIso(legacy.archived_at);
  const status: "active" | "archived" = legacy.status === "archived" || archivedAt !== null ? "archived" : "active";
  const workspaceTenantId =
    legacy.workspace_tenant_id !== undefined &&
    legacy.workspace_tenant_id !== null &&
    legacy.workspace_tenant_id.length > 0
      ? legacy.workspace_tenant_id
      : legacy.tenant_id;
  const versionOfId = legacy.version_of_project_id;
  const versionOfTitle = versionOfId !== undefined && versionOfId !== null ? titlesById.get(versionOfId) : undefined;
  return {
    projectId: legacy.id,
    tenantId: workspaceTenantId,
    title: legacy.title,
    status,
    ...(archivedAt !== null ? { archivedAt } : {}),
    shippedAt: parseOptionalIso(legacy.shipped_at),
    profile: null,
    ...(versionOfId !== undefined && versionOfId !== null && versionOfTitle !== undefined
      ? { versionOf: { projectId: versionOfId, title: versionOfTitle } }
      : {}),
    createdAt: toIsoTimestamp(legacy.created_at),
    updatedAt: toIsoTimestamp(legacy.updated_at),
  };
}

/** Migrates legacy `public.project` rows, their `artifacts.artifact` records, and `app/` files idempotently. */
export async function migrateLegacyProjects(
  store: Store,
  dataDir: string,
  options: LegacyProjectMigrationOptions = {},
): Promise<LegacyProjectMigrationResult> {
  const legacyProjects = await readLegacyProjects();
  if (legacyProjects.length === 0) {
    return { projectsMigrated: 0, artifactsImported: 0, filesImported: 0 };
  }

  const legacyDataDirs = options.legacyDataDirs ?? [
    resolve(process.cwd(), "data"),
    resolve(process.cwd(), "data", "hub"),
  ];
  const titlesById = new Map<string, string>();
  for (const existing of store.state.projects) titlesById.set(existing.projectId, existing.title);
  for (const legacy of legacyProjects) titlesById.set(legacy.id, legacy.title);

  let projectsMigrated = 0;
  let artifactsImported = 0;
  let filesImported = 0;

  for (const legacy of legacyProjects) {
    if (store.state.projects.some((existing) => existing.projectId === legacy.id)) continue;
    const record = buildLegacyProjectRecord(legacy, titlesById);
    let imported: { artifactsImported: number; filesImported: number };
    try {
      imported = await importLegacyProjectContent(legacy, dataDir, legacyDataDirs);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      process.stderr.write(`Warning: skipped corrupt legacy project ${legacy.id}: ${reason}\n`);
      continue;
    }
    artifactsImported += imported.artifactsImported;
    filesImported += imported.filesImported;
    store.state.projects.push(record);
    await store.save();
    projectsMigrated += 1;
  }

  return { projectsMigrated, artifactsImported, filesImported };
}
