import {
  apiRequest,
  downloadArchive,
  ProductApiError,
  projectPath,
  refusalBody,
  tenantPath,
} from "./transport.ts";
import {
  ApiFailure,
  parseRefusal,
  type ProjectImportOptions,
  type ProjectSummary,
} from "./types.ts";
import { workspaceTenantId } from "./auth.ts";
import {
  currentAppVersion,
  listAppVersions,
  listProjectArtifacts,
  readableFailure,
} from "./artifacts.ts";
import {
  AppFolderAdmissionRefusal,
  FolderImportRefusal,
  PROJECT_FILE,
} from "@corbits-builder/schemas/app-files";
import {
  type AppFolderChoice,
  type AppFolderInspect,
  type AppFolderInspection,
  type AppFolderIsolation,
  type ExportSection,
  exportSection,
  MAX_PROJECT_FILE_BYTES,
  ProjectExport,
  type ProjectDeletion,
  type ProjectFolderImport,
  ProjectImportReceipt,
  type ProjectLifecycleReceipt,
  type ProjectMutation,
  type ProjectMutationReceipt,
  type ProjectRemovalBlocker,
  type ProjectRemovalStart,
  ProjectRemovalChanged,
  type ProjectShipReceipt,
  type ProjectSummary as ProjectSummaryRow,
  type ProjectSummaryList,
  type ProjectView,
} from "@corbits-builder/schemas/project";
import {
  readProjectImport,
  type ProjectImport,
} from "@corbits-builder/schemas/project-import";
import { type } from "arktype";
import JSZip from "jszip";
import { wording } from "../config.ts";

/**
 * The project id is client-minted (`ProjectId`: alphanumeric, `-`/`_`,
 * <= 128), so creation names one up front rather than letting the server mint
 * it. A short random slug satisfies the pattern without reading like a
 * title, which the mutation carries separately.
 */
function newProjectId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  let out = "sb-";
  for (const byte of bytes) out += alphabet[byte % alphabet.length]!;
  return out;
}

function mutateProject(
  tenantId: string,
  projectId: string,
  mutation: ProjectMutation,
): Promise<typeof ProjectMutationReceipt.infer> {
  return apiRequest(
    `${projectPath(tenantId, projectId)}/mutations`,
    undefined,
    mutation,
  );
}

/**
 * Creates the project with one `create_project` mutation. The server deploys and
 * attaches the coordinator, then mails it `problemStatement` as the first chat
 * message, before this returns. It names the project from that, or from `nameFrom` when the message
 * goes later with files. `appFolder` says which folder on the server's machine the project
 * works in, and how its coder runs.
 */
export async function createProject(payload: {
  nameFrom?: string;
  problemStatement?: string;
  profile?: string;
  appFolder?: AppFolderChoice;
}): Promise<{ projectId: string }> {
  const tenantId = await workspaceTenantId();
  const projectId = newProjectId();
  try {
    await mutateProject(tenantId, projectId, {
      mutationId: crypto.randomUUID(),
      idempotencyKey: crypto.randomUUID(),
      command: "create_project",
      payload,
    });
  } catch (cause) {
    throw await creationFailure(cause);
  }
  return { projectId };
}

/**
 * What creating a project would find: in the folder at `path`, or without one in the projects
 * folder. Only a server that takes folders answers. Nothing in the folder changes.
 */
export async function inspectAppFolder(
  input: AppFolderInspect,
  signal?: AbortSignal,
): Promise<AppFolderInspection> {
  const tenantId = await workspaceTenantId();
  return apiRequest(
    `${tenantPath(tenantId)}/projects/app-folder`,
    signal,
    input,
  );
}

const JsonParse = type("string.json.parse");
const FolderRefusal = AppFolderAdmissionRefusal.or(FolderImportRefusal);

/** The server's refusal to create a project, with its code and message when it gave them. */
async function creationFailure(cause: unknown): Promise<unknown> {
  if (!(cause instanceof ProductApiError)) return cause;
  const { code, message, found } = parseRefusal(await refusalBody(cause));
  const folderRefusal = FolderRefusal(code);
  return new ApiFailure(
    {
      code: code ?? "project_create_failed",
      message:
        folderRefusal instanceof type.errors
          ? (message ?? wording.newProject.createFailed)
          : wording.projectFolder.folderRefusal(folderRefusal, found),
      correlationId: "-",
      retryable: false,
    },
    cause.response.status,
  );
}

/** The project read, verbatim: title and lifecycle. */
export async function getProject(
  projectId: string,
  signal?: AbortSignal,
): Promise<ProjectView> {
  const tenantId = await workspaceTenantId();
  return apiRequest(projectPath(tenantId, projectId), signal);
}

function summaryOf(row: ProjectSummaryRow): ProjectSummary {
  return {
    id: row.projectId,
    title: row.title,
    stage: row.stage,
    shippedAt: row.shippedAt,
    archivedAt: row.status === "archived" ? row.updatedAt : null,
    createdAt: row.createdAt,
    lastActivityAt: row.lastActivityAt,
    ...(row.removal === undefined ? {} : { removal: row.removal }),
  };
}

export function listProjectRows(
  tenantId: string,
  status: "active" | "archived" | "all" = "active",
  signal?: AbortSignal,
): Promise<typeof ProjectSummaryList.infer> {
  const search = new URLSearchParams({ status });
  return apiRequest(
    `${tenantPath(tenantId)}/projects?${search.toString()}`,
    signal,
  );
}

export async function listProjects(
  status?: "active" | "archived" | "all",
  signal?: AbortSignal,
): Promise<ProjectSummary[]> {
  const tenantId = await workspaceTenantId();
  const page = await listProjectRows(tenantId, status ?? "active", signal);
  return page.projects.map(summaryOf);
}

export async function archiveProject(projectId: string): Promise<void> {
  const tenantId = await workspaceTenantId();
  await apiRequest<typeof ProjectLifecycleReceipt.infer>(
    `${projectPath(tenantId, projectId)}/archive`,
    undefined,
    {},
  );
}

export async function restoreProject(projectId: string): Promise<void> {
  const tenantId = await workspaceTenantId();
  await apiRequest<typeof ProjectLifecycleReceipt.infer>(
    `${projectPath(tenantId, projectId)}/restore`,
    undefined,
    {},
  );
}

/**
 * Deletes the project for good. A folder of the person's that it worked in stays, its documents up to
 * date. ignoredBlockers are the keys of the blockers the person was shown; removal is the start of the
 * removal they saw as ready, for a delete that shows none.
 */
export async function deleteProject(
  projectId: string,
  ignoredBlockers: readonly string[],
  removal?: string,
): Promise<void> {
  const tenantId = await workspaceTenantId();
  const deletion: ProjectDeletion = {
    ignoredBlockers: [...ignoredBlockers],
    ...(removal === undefined ? {} : { removal }),
  };
  await apiRequest(
    projectPath(tenantId, projectId),
    undefined,
    deletion,
    "DELETE",
  );
}

/** Has the coordinator do what must be done first. approved are the keys of the blockers shown. */
export async function startRemoval(
  projectId: string,
  approved: readonly string[],
): Promise<void> {
  const tenantId = await workspaceTenantId();
  const start: ProjectRemovalStart = { approved: [...approved] };
  await apiRequest(
    `${projectPath(tenantId, projectId)}/removal`,
    undefined,
    start,
  );
}

export async function cancelRemoval(projectId: string): Promise<void> {
  const tenantId = await workspaceTenantId();
  await apiRequest(
    `${projectPath(tenantId, projectId)}/removal`,
    undefined,
    {},
    "DELETE",
  );
}

/** What blocks the removal now, when that is why it was refused. */
export async function changedBlockers(
  cause: unknown,
): Promise<readonly ProjectRemovalBlocker[] | undefined> {
  if (!(cause instanceof ProductApiError)) return undefined;
  const changed = ProjectRemovalChanged(await refusalBody(cause));
  return changed instanceof type.errors ? undefined : changed.blockers;
}

/** Sets or clears the person's shipped mark; the project stays active either way. */
export async function shipProject(
  projectId: string,
  shipped: boolean,
): Promise<void> {
  const tenantId = await workspaceTenantId();
  await apiRequest<ProjectShipReceipt>(
    `${projectPath(tenantId, projectId)}/${shipped ? "ship" : "unship"}`,
    undefined,
    {},
  );
}

/** Renames through a `rename_project` mutation. */
export async function renameProject(
  projectId: string,
  title: string,
): Promise<void> {
  const trimmed = title.trim();
  if (trimmed.length === 0) {
    throw new ApiFailure({
      code: "validation_failed",
      message: wording.library.nameRequired,
      correlationId: "-",
      retryable: false,
    });
  }
  const tenantId = await workspaceTenantId();
  await mutateProject(tenantId, projectId, {
    mutationId: crypto.randomUUID(),
    idempotencyKey: crypto.randomUUID(),
    command: "rename_project",
    payload: { title: trimmed },
  });
}

/** Sets how a folder project's coder runs; sandboxing one also stops a coder that is running. */
export async function setProjectIsolation(
  projectId: string,
  isolation: AppFolderIsolation,
): Promise<void> {
  await mutateProject(await workspaceTenantId(), projectId, {
    mutationId: crypto.randomUUID(),
    idempotencyKey: crypto.randomUUID(),
    command: "set_isolation",
    payload: { isolation },
  });
}

/** The project as a zip of the given sections (all when absent), always with project.json. */
export async function exportProject(
  projectId: string,
  sections?: readonly ExportSection[],
) {
  try {
    const app =
      sections === undefined || sections.includes("build")
        ? await currentAppVersion(projectId)
        : undefined;
    const tenantId = await workspaceTenantId();
    const params = new URLSearchParams({
      ...(sections === undefined ? {} : { sections: sections.join(",") }),
      ...(app?.version === undefined ? {} : { version: String(app.version) }),
    });
    const query = params.size === 0 ? "" : `?${params}`;
    return {
      ...(await downloadArchive(
        `${projectPath(tenantId, projectId)}/export/archive${query}`,
        "project.zip",
      )),
      ...(app ? { note: app.note } : {}),
    };
  } catch (cause) {
    throw await readableFailure(cause);
  }
}

/** The export sections the project has anything filed for. */
export async function exportSections(
  projectId: string,
): Promise<Set<ExportSection>> {
  // A coder workspace with nothing filed yet still offers its build; only the export files it.
  try {
    const app = await listAppVersions(projectId);
    const { artifacts } = await listProjectArtifacts(projectId);
    const sections = new Set(artifacts.map(({ kind }) => exportSection(kind)));
    if (app.snapshot.ready) sections.add("build");
    return sections;
  } catch (cause) {
    throw await readableFailure(cause);
  }
}

const invalidImport = (cause?: unknown) =>
  new ApiFailure(
    {
      code: "invalid_project_import",
      message: wording.importProject.invalid,
      correlationId: "-",
      retryable: false,
    },
    undefined,
    { cause },
  );

const startsWithZipSignature = (bytes: Uint8Array) =>
  bytes[0] === 0x50 && bytes[1] === 0x4b;

type ZipEntryInternals = JSZip.JSZipObject & {
  _data?: { uncompressedSize?: unknown };
  internalStream?: (type: "uint8array") => JSZip.JSZipStreamHelper<Uint8Array>;
};

function declaredUncompressedSize(
  entry: ZipEntryInternals,
): number | undefined {
  const size = entry._data?.uncompressedSize;
  return typeof size === "number" && Number.isFinite(size) ? size : undefined;
}

function readBoundedEntryText(
  entry: ZipEntryInternals,
  maxBytes: number,
): Promise<string> {
  const declared = declaredUncompressedSize(entry);
  if (declared !== undefined && (declared < 0 || declared > maxBytes)) {
    return Promise.reject(invalidImport());
  }
  const stream =
    typeof entry.internalStream === "function"
      ? entry.internalStream("uint8array")
      : undefined;
  if (!stream) return Promise.reject(invalidImport());
  return new Promise<string>((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    let settled = false;
    const fail = (cause?: unknown) => {
      if (settled) return;
      settled = true;
      stream.pause();
      chunks.length = 0;
      reject(cause instanceof ApiFailure ? cause : invalidImport(cause));
    };
    stream
      .on("data", (chunk) => {
        if (settled) return;
        total += chunk.byteLength;
        if (total > maxBytes) {
          fail();
          return;
        }
        chunks.push(chunk);
      })
      .on("error", (cause) => {
        fail(cause);
      })
      .on("end", () => {
        if (settled) return;
        settled = true;
        const combined = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        resolve(new TextDecoder().decode(combined));
      })
      .resume();
  });
}

async function projectJsonOf(archive: Uint8Array): Promise<string> {
  try {
    const entry = (await JSZip.loadAsync(archive)).file(PROJECT_FILE);
    if (entry === null || entry.dir) throw invalidImport();
    // JSZip inflates lazily, so stream under a byte cap to stop zip bombs before decoding.
    return await readBoundedEntryText(entry, MAX_PROJECT_FILE_BYTES);
  } catch (cause) {
    // JSZip rejects only an archive it cannot read.
    if (cause instanceof ApiFailure) throw cause;
    throw invalidImport(cause);
  }
}

/** The project.json text of an export's zip, or the file itself when it is that JSON. */
async function importText(file: Blob): Promise<string> {
  if (file.size > MAX_PROJECT_FILE_BYTES) throw invalidImport();
  const bytes = new Uint8Array(await file.arrayBuffer());
  return startsWithZipSignature(bytes)
    ? projectJsonOf(bytes)
    : new TextDecoder().decode(bytes);
}

/** An exported file from this app or the original Solution Builder, in this app's format. */
export async function readImportFile(file: Blob): Promise<ProjectImport> {
  const parsed = JsonParse(await importText(file));
  if (parsed instanceof type.errors) throw invalidImport();
  const read = readProjectImport(parsed);
  if (read instanceof type.errors) throw invalidImport();
  return read;
}

/** Starts a new project from an exported file; the server files its documents first. */
export const importProject = ({ file, profile }: ProjectImportOptions) =>
  postImport(ProjectExport.assert(file), profile);

/**
 * Starts a new project that works in a folder holding a project file of Builder's; the server files
 * the documents it finds there first, none of them approved.
 */
export const importProjectFolder = ({
  profile,
  ...source
}: ProjectFolderImport & { profile?: string }) => postImport(source, profile);

async function postImport(
  source: ProjectExport | ProjectFolderImport,
  profile: string | undefined,
): Promise<{ projectId: string }> {
  const tenantId = await workspaceTenantId();
  const search = new URLSearchParams();
  if (profile !== undefined) search.set("profile", profile);
  const qs = search.toString();
  try {
    return ProjectImportReceipt.assert(
      await apiRequest(
        `${tenantPath(tenantId)}/projects/import${qs ? `?${qs}` : ""}`,
        undefined,
        source,
      ),
    );
  } catch (cause) {
    throw await creationFailure(cause);
  }
}
