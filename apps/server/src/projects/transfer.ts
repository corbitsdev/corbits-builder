import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  APP_VERSION_HEADER,
  bundleFiles,
} from "@corbits-builder/schemas/app-files";
import {
  AppBundle,
  ApprovalPackageManifest,
  DocumentContent,
  MATERIAL_KIND,
} from "@corbits-builder/schemas/artifact";
import { downloadName } from "@corbits-builder/schemas/download-name";
import {
  EXPORT_SECTIONS,
  ExportSection,
  exportSection,
  ProjectExport,
  ProjectImportReceipt,
} from "@corbits-builder/schemas/project";
import { readProjectImport } from "@corbits-builder/schemas/project-import";
import { zip } from "@corbits/zip";
import { type } from "arktype";
import { personOf, requireWorkspaceChange } from "../auth/auth.ts";
import { json, readJsonBody, refuse, type Router } from "../auth/router.ts";
import type { Core } from "../core/runtime.ts";
import { deleteProjectData } from "../db/db.ts";
import type { ProjectRecord, Store } from "../db/store.ts";
import type { Settings } from "../settings/settings.ts";
import { readFiled } from "./files.ts";
import {
  artifactReader,
  findArtifact,
  Project,
  projectRoot,
  readExistingProjectData,
  type Artifact,
  type ArtifactReader,
  type ArtifactVersion,
  type ProjectData,
} from "./project.ts";
import {
  attachment,
  isErrorCode,
  materialBytes,
  materialName,
  safeWriteInside,
} from "./shared.ts";
import { WORDING } from "./wording.ts";

type Reviewer = { name: string; persona: string };

const APPROVAL_PACKAGE_KIND = "approval_package";
// Exported projects can embed base64 materials alongside documents, exceeding the default 1 MiB JSON cap.
const MAX_IMPORT_JSON_BYTES = 128 * 1024 * 1024;
const PackageManifest = type("string.json.parse").to(
  ApprovalPackageManifest.onDeepUndeclaredKey("ignore"),
);
// A package summarizes planning and design documents; it never packs the app or another package.
const UNPACKED_KINDS: ReadonlySet<string> = new Set([
  "app",
  APPROVAL_PACKAGE_KIND,
]);

/**
 * Parses and validates an approval package manifest.json against the schema and
 * verifies every declared packed source artifact exists at its declared version.
 */
export function validateApprovalPackageManifest(
  rawJson: string,
  projectData: ProjectData,
): typeof ApprovalPackageManifest.infer | string {
  const manifest = PackageManifest(rawJson);
  if (manifest instanceof type.errors)
    return `The package's manifest.json does not read: ${manifest.summary}`;
  for (const source of manifest.sources) {
    if (UNPACKED_KINDS.has(source.kind)) continue;
    const artifact = projectData.artifacts.find(
      (each) => each.artifactId === source.artifactId,
    );
    const hasVersion = artifact?.versions.some(
      (each) => each.version === source.version,
    );
    if (!hasVersion)
      return `The ${source.kind} v${String(source.version)} its manifest names is not saved.`;
  }
  return manifest;
}

// Where the materials route keeps the person's attached files; they are the project's materials.
const inputsOf = (dataDirectory: string, projectId: string) =>
  join(
    projectRoot(dataDirectory, projectId),
    "coordinator",
    "workspace",
    "inputs",
  );

const isContained = (path: string) =>
  path !== "" &&
  !path.startsWith("/") &&
  !path.includes("\\") &&
  !path.split("/").includes("..");

async function current(
  read: ArtifactReader,
  artifact: Artifact,
  version?: number,
) {
  const saved = await read(artifact, version);
  if (!saved)
    throw new Error(
      `${artifact.kind} ${artifact.artifactId} has no stored content${version === undefined ? "" : ` at version ${String(version)}`}`,
    );
  return saved;
}

/** The person's attached files by name, or none when nothing was attached. */
async function attached(
  dataDirectory: string,
  projectId: string,
): Promise<{ name: string; path: string }[]> {
  const folder = inputsOf(dataDirectory, projectId);
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => ({ name: entry.name, path: join(folder, entry.name) }));
  } catch (cause) {
    if (isErrorCode(cause, "ENOENT")) return [];
    throw cause;
  }
}

/**
 * A material's stored content, which materialBytes turns back into the same bytes: UTF-8 text when
 * short enough, or a base64 data: URL otherwise, and for text that itself starts as a data: URL.
 */
export function materialContent(bytes: Uint8Array, mimeType: string): string {
  try {
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    if (DocumentContent.allows(text) && !text.startsWith("data:")) return text;
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
  }
  return `data:${mimeType || "application/octet-stream"};base64,${Buffer.from(bytes).toString("base64")}`;
}

/** The project as project.json: filed documents and materials in the chosen sections. */
async function projectFile(
  read: ArtifactReader,
  record: ProjectRecord,
  data: ProjectData,
  dataDirectory: string,
  sections: readonly ExportSection[] = EXPORT_SECTIONS,
  appVersion?: number,
): Promise<ProjectExport> {
  const documents = [];
  for (const artifact of data.artifacts) {
    // Design options are one round's candidates; the chosen one is the design.
    if (artifact.kind === "design_option" || artifact.kind === MATERIAL_KIND)
      continue;
    const section = exportSection(artifact.kind);
    if (!sections.includes(section)) continue;
    const saved = await current(
      read,
      artifact,
      section === "build" ? appVersion : undefined,
    );
    if (saved.content === "") continue;
    documents.push({
      kind: artifact.kind,
      title: artifact.title,
      content: saved.content,
      approved: artifact.approvedVersion === saved.version.version,
    });
  }
  const materials = sections.includes("planning")
    ? await Promise.all(
        (await attached(dataDirectory, record.projectId)).map(
          async ({ name, path }) => ({
            title: name,
            content: materialContent(
              await Bun.file(path).bytes(),
              Bun.file(path).type,
            ),
          }),
        ),
      )
    : [];
  return ProjectExport.assert({
    format: "corbits-builder.project",
    version: 1,
    title: record.title,
    documents,
    materials,
  });
}

/** Project zip archive: project.json, then planning/, design/ and build/ as the sections ask. */
export async function projectArchive(
  core: Core,
  record: ProjectRecord,
  data: ProjectData,
  dataDirectory: string,
  sections: readonly ExportSection[],
  appVersion: number | undefined,
): Promise<Map<string, string | Uint8Array<ArrayBuffer>>> {
  const read = artifactReader(core, record.projectId);
  const files = new Map<string, string | Uint8Array<ArrayBuffer>>([
    [
      "project.json",
      JSON.stringify(
        await projectFile(
          read,
          record,
          data,
          dataDirectory,
          sections,
          appVersion,
        ),
        null,
        2,
      ),
    ],
  ]);
  const add = (
    directory: string,
    bundle: Record<string, string | Uint8Array>,
  ) => {
    for (const [path, data] of Object.entries(bundle))
      if (isContained(path))
        files.set(
          `${directory}/${path}`,
          typeof data === "string" ? data : new Uint8Array(data),
        );
  };
  const options = new Set<string>();
  for (const artifact of data.artifacts) {
    const section = exportSection(artifact.kind);
    if (!sections.includes(section) || artifact.kind === MATERIAL_KIND)
      continue;
    if (section === "build") {
      const saved = await current(read, artifact, appVersion);
      add("build", bundleFiles(AppBundle.assert(JSON.parse(saved.content))));
      continue;
    }
    const saved = await current(read, artifact);
    if (section === "planning")
      files.set(`planning/${artifact.kind}.md`, saved.content);
    else {
      const bundle: Record<string, string | Uint8Array> = saved.version.files
        ? await readFiled(core, saved.version.files, { excludeShots: true })
        : { "DESIGN.md": saved.content };
      if (artifact.kind === "design") add("design", bundle);
      else add(`design/options/${uniqueName(artifact.title, options)}`, bundle);
    }
  }
  if (sections.includes("planning"))
    for (const { name, path } of await attached(
      dataDirectory,
      record.projectId,
    ))
      files.set(`planning/materials/${name}`, await Bun.file(path).bytes());
  return files;
}

/** One approval package version as a zip archive, or why its folder cannot be packed. */
async function packageArchive(
  project: { read: ArtifactReader; data: ProjectData; title: string },
  packageTitle: string,
  saved: ArtifactVersion,
  folder: Record<string, Uint8Array<ArrayBuffer>>,
  reviewer: Reviewer | undefined,
): Promise<
  | {
      filename: string;
      entries: { path: string; data: string | Uint8Array<ArrayBuffer> }[];
    }
  | string
> {
  const { read, data, title: projectTitle } = project;
  const written = folder["manifest.json"];
  if (!written) return "The package folder has no manifest.json.";
  const manifest = validateApprovalPackageManifest(
    new TextDecoder().decode(written),
    data,
  );
  if (typeof manifest === "string") return manifest;
  const documents: { path: string; data: string }[] = [];
  for (const source of manifest.sources) {
    if (UNPACKED_KINDS.has(source.kind)) continue;
    const artifact = data.artifacts.find(
      (each) => each.artifactId === source.artifactId,
    );
    const doc = artifact && (await read(artifact, source.version));
    if (!doc)
      return `The ${source.kind} v${String(source.version)} its manifest names is not saved.`;
    documents.push({ path: `documents/${source.kind}.md`, data: doc.content });
  }
  const own = Object.entries(folder)
    .filter(([path]) => path !== "manifest.json")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, data]) => ({ path, data }));
  const packed = {
    version: saved.version,
    sha256: saved.sha256,
    ...(reviewer ? { reviewer } : {}),
    ...manifest,
  };
  const paths = [
    "manifest.json",
    ...own.map(({ path }) => path),
    ...documents.map(({ path }) => path),
  ];
  const words = WORDING.packageReadme;
  const readme = [
    words.title(projectTitle, packageTitle, saved.version),
    ...(reviewer
      ? ["", words.preparedFor(reviewer.name, reviewer.persona)]
      : []),
    "",
    words.audience(manifest.audience),
    "",
    words.decision(manifest.decisionNeeded),
    "",
    words.contents,
    "",
    ...paths.map((path) => `- \`${path}\``),
  ].join("\n");
  const name = reviewer
    ? downloadName(
        projectTitle.toLowerCase(),
        [
          "approval-package-for",
          reviewer.name.toLowerCase(),
          reviewer.persona.toLowerCase(),
        ],
        "package",
      )
    : downloadName(
        projectTitle,
        ["package", `v${String(saved.version)}`],
        "package",
      );
  return {
    filename: `${name}.zip`,
    entries: [
      { path: "README.md", data: `${readme}\n` },
      { path: "manifest.json", data: JSON.stringify(packed, null, 2) },
      ...own,
      ...documents,
    ],
  };
}

function uniqueName(title: string, taken: Set<string>) {
  let name = downloadName(title, [], "option");
  for (let copy = 2; taken.has(name.toLowerCase()); copy++)
    name = downloadName(title, [String(copy)], "option");
  taken.add(name.toLowerCase());
  return name;
}

/** Files an imported project's documents and materials into a project no session has opened yet. */
async function fileImport(
  project: Project,
  inputs: string,
  file: ProjectExport,
) {
  for (const { approved, ...document } of file.documents) {
    const filed = await project.file(document);
    if (approved) await project.approve(filed.artifactId, filed.version);
  }
  const names = new Set<string>();
  for (const { title, content } of file.materials ?? []) {
    const bytes = materialBytes(content);
    const kept = await project.attach(
      { title: materialName(title), bytes },
      (name) => safeWriteInside(inputs, name, bytes),
    );
    names.add(`inputs/${kept.title}`);
  }
  return [...names];
}

async function exportArchiveResponse(
  record: ProjectRecord,
  url: URL,
  dataDirectory: string,
  core: Core,
): Promise<Response> {
  const asked = url.searchParams.get("sections");
  const sections = ExportSection.array()(
    asked === null ? EXPORT_SECTIONS : asked.split(","),
  );
  if (sections instanceof type.errors)
    return refuse(400, "invalid_export_sections", sections.summary);
  const version = url.searchParams.get("version");
  const appVersion = version === null ? undefined : Number(version);
  if (
    appVersion !== undefined &&
    !(Number.isInteger(appVersion) && appVersion > 0)
  )
    return refuse(
      400,
      "invalid_app_version",
      "version is a whole number from 1.",
    );
  const data = await readExistingProjectData(record.projectId, core);
  if (
    appVersion !== undefined &&
    !findArtifact(data, "app")?.versions.some(
      (each) => each.version === appVersion,
    )
  )
    return refuse(
      404,
      "app_version_not_found",
      "No app version of that number is filed.",
    );
  const name = `${downloadName(record.title)}.zip`;
  const files = await projectArchive(
    core,
    record,
    data,
    dataDirectory,
    sections,
    appVersion,
  );
  return new Response(
    await zip([...files].map(([path, data]) => ({ path, data }))),
    {
      headers: {
        "content-type": "application/zip",
        "content-disposition": attachment(name),
        "cache-control": "no-store",
      },
    },
  );
}

async function appArchiveResponse(
  record: ProjectRecord,
  url: URL,
  dataDirectory: string,
  core: Core,
): Promise<Response> {
  const asked = url.searchParams.get("version");
  const version = asked === null ? undefined : Number(asked);
  if (version !== undefined && !(Number.isInteger(version) && version > 0))
    return refuse(
      400,
      "invalid_app_version",
      "version is a whole number from 1.",
    );
  const data = await readExistingProjectData(record.projectId, core);
  const app = findArtifact(data, "app");
  const read =
    app && (await artifactReader(core, record.projectId)(app, version));
  if (!read)
    return refuse(
      404,
      "app_not_filed",
      version === undefined
        ? "No app is saved for this project yet."
        : "No app version of that number is filed.",
    );
  const name = downloadName(record.title);
  const files = Object.entries(
    bundleFiles(AppBundle.assert(JSON.parse(read.content))),
  )
    .filter(([path]) => isContained(path))
    .map(([path, data]) => ({
      path: `${name}/${path}`,
      data: typeof data === "string" ? data : new Uint8Array(data),
    }));
  const saved = `v${String(read.version.version)}`;
  return new Response(await zip(files), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": attachment(`${name}-${saved}.zip`),
      [APP_VERSION_HEADER]: saved,
      "cache-control": "no-store",
    },
  });
}

async function packageZipResponse(
  record: ProjectRecord,
  versionParam: string | undefined,
  url: URL,
  dataDirectory: string,
  core: Core,
): Promise<Response> {
  const version = Number(versionParam);
  if (!(Number.isInteger(version) && version > 0))
    return refuse(
      400,
      "invalid_package_version",
      "The package version is a whole number from 1.",
    );
  const data = await readExistingProjectData(record.projectId, core);
  const saved = findArtifact(data, APPROVAL_PACKAGE_KIND);
  const filed = saved?.versions.find((each) => each.version === version);
  if (!saved || !filed?.files)
    return refuse(
      404,
      "package_not_found",
      "No approval package of that version is saved.",
    );
  const name = url.searchParams.get("reviewerName")?.trim() ?? "";
  const reviewer =
    name === ""
      ? undefined
      : { name, persona: url.searchParams.get("persona")?.trim() ?? "" };
  const built = await packageArchive(
    { read: artifactReader(core, record.projectId), data, title: record.title },
    saved.title,
    filed,
    await readFiled(core, filed.files, { excludeShots: true }),
    reviewer,
  );
  if (typeof built === "string")
    return refuse(422, "invalid_approval_package", built);
  return new Response(await zip(built.entries), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": attachment(built.filename),
      "cache-control": "no-store",
    },
  });
}

async function importProjectResponse(
  deps: {
    router: Router;
    store: Store;
    settings: Settings;
    dataDirectory: string;
    core: Core;
  },
  request: Request,
  tenantId: string,
  url: URL,
): Promise<Response> {
  const { router, store, settings, dataDirectory, core } = deps;
  requireWorkspaceChange(
    store,
    request,
    tenantId,
    "A member of this workspace can read its projects but not change them.",
  );
  const mediaType = (request.headers.get("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (mediaType !== "application/json")
    return refuse(
      415,
      "json_content_type_required",
      "Send the project file as JSON.",
    );
  const body = await readJsonBody(request, MAX_IMPORT_JSON_BYTES);
  const read = readProjectImport(body);
  if (read instanceof type.errors)
    return refuse(400, "invalid_project_import", read.summary);
  const kinds = read.file.documents.map((document) => document.kind);
  if (new Set(kinds).size !== kinds.length)
    return refuse(
      400,
      "duplicate_document_kind",
      "The file has two documents of one kind.",
    );
  const person = personOf(store, request);
  const principal =
    person?.id ??
    store.state.workspaces.find((workspace) => workspace.id === tenantId)
      ?.ownerId;
  // Refused before anything is filed, so a project that cannot start leaves nothing behind.
  const profile = settings.profileFor(
    tenantId,
    person?.id,
    url.searchParams.get("profile") ?? undefined,
  );
  if (!profile) return refuse(409, "model_provider_missing", WORDING.noModel);

  const projectId = `i-${crypto.randomUUID().replaceAll("-", "")}`;
  const root = projectRoot(dataDirectory, projectId);
  const rollbackImport = async () => {
    const snapshot = await core
      .readSnapshotByProject(projectId)
      .catch(() => undefined);
    const state = snapshot?.state;
    const artifactKeys = state
      ? [
          ...new Set([
            ...state.allArtifactKeys,
            ...state.artifacts.flatMap((artifact) =>
              artifact.versions.map(
                (version) =>
                  `artifact:${artifact.artifactId}:${String(version.version)}`,
              ),
            ),
          ]),
        ]
      : [];
    const runIds = await core
      .listRunsByProject(projectId)
      .catch(() => [] as readonly string[]);
    for (const runId of runIds) {
      await core.deleteRun(runId).catch(() => {});
    }
    await deleteProjectData(projectId, artifactKeys).catch(() => {});
    await rm(root, { recursive: true, force: true }).catch(() => {});
  };

  let created: Response | undefined;
  try {
    const project = await Project.open(projectId, root, core, {
      tenantId,
      workspaceId: tenantId,
      principal,
    });
    const materials = await fileImport(
      project,
      inputsOf(dataDirectory, projectId),
      read.file,
    );
    // The project is created through the server's own create route, after filing, so the coordinator's
    // first look already shows every imported document.
    created = await router.handle(
      new Request(
        new URL(
          `/api/tenants/${encodeURIComponent(tenantId)}/projects/${projectId}/mutations`,
          request.url,
        ).toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: request.headers.get("cookie") ?? "",
          },
          body: JSON.stringify({
            mutationId: crypto.randomUUID(),
            command: "create_project",
            payload: {
              title: read.file.title,
              profile,
              problemStatement: [
                WORDING.imported,
                materials.length > 0 ? WORDING.materialNote(materials) : "",
              ]
                .join("\n")
                .trim(),
            },
          }),
        },
      ),
    );
    if (!created) throw new Error("The create route is not mounted.");
    if (!created.ok) {
      await rollbackImport();
      return created;
    }
  } catch (cause) {
    await rollbackImport();
    throw cause;
  }
  return json(
    ProjectImportReceipt.assert({ projectId, omitted: read.omitted }),
  );
}

/** Export a project as project.json or zip, and import one as a new project. */
export function mountTransfer(
  router: Router,
  store: Store,
  settings: Settings,
  dataDirectory: string,
  core: Core,
) {
  const P = "/api/tenants/:tenantId/projects/:projectId";
  const recordOf = (params: Record<string, string>) =>
    store.state.projects.find(
      (record) =>
        record.tenantId === params["tenantId"] &&
        record.projectId === params["projectId"],
    );

  router.get(`${P}/export`, async (_request, params, url) => {
    const record = recordOf(params);
    if (!record)
      return refuse(404, "project_not_found", WORDING.projectMissing);
    const asked = url.searchParams.get("sections");
    const sections = ExportSection.array()(
      asked === null ? EXPORT_SECTIONS : asked.split(","),
    );
    if (sections instanceof type.errors)
      return refuse(400, "invalid_export_sections", sections.summary);
    return json(
      await projectFile(
        artifactReader(core, record.projectId),
        record,
        await readExistingProjectData(record.projectId, core),
        dataDirectory,
        sections,
      ),
    );
  });

  router.get(`${P}/export/archive`, async (_request, params, url) => {
    const record = recordOf(params);
    if (!record)
      return refuse(404, "project_not_found", WORDING.projectMissing);
    return exportArchiveResponse(record, url, dataDirectory, core);
  });

  // App archive download: one filed app version, the latest without ?version, under one folder named
  // after the project.
  router.get(`${P}/app/archive`, async (_request, params, url) => {
    const record = recordOf(params);
    if (!record)
      return refuse(404, "project_not_found", WORDING.projectMissing);
    return appArchiveResponse(record, url, dataDirectory, core);
  });

  // Approval package zip: the presenter's saved folder at that version, the documents its
  // manifest names at the versions it names, and a README; for one reviewer, named for them.
  router.get(`${P}/packages/:version/zip`, async (_request, params, url) => {
    const record = recordOf(params);
    if (!record)
      return refuse(404, "project_not_found", WORDING.projectMissing);
    return packageZipResponse(
      record,
      params["version"],
      url,
      dataDirectory,
      core,
    );
  });

  router.post(
    "/api/tenants/:tenantId/projects/import",
    (request, { tenantId = "" }, url) =>
      importProjectResponse(
        {
          router,
          store,
          settings,
          dataDirectory,
          core,
        },
        request,
        tenantId,
        url,
      ),
  );
}
