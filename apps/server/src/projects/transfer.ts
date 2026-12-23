import { readdir, rename, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import {
  addBundleFile,
  APP_VERSION_HEADER,
  BOOKKEEPING_MARK,
  bundleFiles,
  DOCUMENTS_DIRECTORY,
  PROJECT_FILE,
  type AppFiles,
  type FolderImportRefusal,
} from "@corbits-builder/schemas/app-files";
import {
  APP_KIND,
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
  isContainedPath,
  MAX_PROJECT_FILE_BYTES,
  ProjectExport,
  ProjectFolderImport,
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
import {
  ATTACHMENTS_DIRECTORY,
  checkAppFolder,
  documentsIn,
  holdsPersonsFiles,
  namesGit,
  projectRoot,
  refuseFolder,
  STAGED_PROJECT_FILE,
} from "./app-folder.ts";
import { fileContents, readFiled } from "./files.ts";
import {
  artifactReader,
  FILE_KIND,
  findArtifact,
  Project,
  readExistingProjectData,
  readRunBytes,
  type Artifact,
  type ArtifactReader,
  type ArtifactVersion,
  type FiledArtifact,
  type ProjectData,
} from "./project.ts";
import {
  isErrnoCode,
  safeReadInside,
  safeRemoveInside,
  safeWriteInside,
} from "@corbits-builder/isolation/safe-files";
import { attachment, materialBytes, materialName } from "./shared.ts";
import { WORDING } from "./wording.ts";

type Reviewer = { name: string; persona: string };
type AttachedMaterial = {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
  mediaType: string;
};

const APPROVAL_PACKAGE_KIND = "approval_package";
const ATTACHMENTS_MARK = `${ATTACHMENTS_DIRECTORY}/.gitignore`;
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

/** The person's attached files from Core's blobs, failing when any stored bytes are missing. */
async function attached(
  core: Core,
  projectId: string,
  data: ProjectData,
): Promise<AttachedMaterial[]> {
  const materials = data.artifacts.filter(
    (artifact) => artifact.kind === MATERIAL_KIND,
  );
  if (materials.length === 0) return [];
  const runId = await core.findProjectRun(projectId);
  const files: AttachedMaterial[] = [];
  for (const artifact of materials) {
    const blob = artifact.versions.at(-1)?.blob;
    const raw =
      blob && runId ? await readRunBytes(core, runId, blob) : undefined;
    if (!blob || !raw)
      throw new Error(
        `${artifact.kind} ${artifact.artifactId} has no stored content`,
      );
    files.push({
      name: artifact.title,
      bytes: new Uint8Array(raw),
      mediaType: blob.mediaType,
    });
  }
  return files;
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

type ExportedDocument = {
  artifact: Artifact;
  section: ExportSection;
  version: number;
  content: string;
  /** Its own files, by path, when that version was saved as a folder. */
  files?: Record<string, Uint8Array<ArrayBuffer>>;
};

/** Every document in the chosen sections, at its current version, with its own files. */
async function exportedDocuments(
  core: Core,
  record: ProjectRecord,
  data: ProjectData,
  sections: readonly ExportSection[],
  appVersion?: number,
): Promise<ExportedDocument[]> {
  const read = artifactReader(core, record.projectId);
  const documents: ExportedDocument[] = [];
  for (const artifact of data.artifacts) {
    const section = exportSection(artifact.kind);
    if (artifact.kind === MATERIAL_KIND || !sections.includes(section))
      continue;
    const { version, content } = await current(
      read,
      artifact,
      section === "build" ? appVersion : undefined,
    );
    const files =
      version.files &&
      Object.fromEntries(
        Object.entries(
          await readFiled(core, version.files, { excludeShots: true }),
        ).filter(([path]) => isContainedPath(path)),
      );
    const hasFiles = files !== undefined && Object.keys(files).length > 0;
    if (content === "" && !hasFiles) continue;
    documents.push({
      artifact,
      section,
      version: version.version,
      content,
      ...(hasFiles ? { files } : {}),
    });
  }
  return documents;
}

// Design options are one round's candidates; the chosen one is the design.
const isOption = ({ kind }: Pick<Artifact, "kind">) => kind === "design_option";

function packedFiles(files: Readonly<Record<string, Uint8Array>>) {
  const packed: Required<AppBundle> = { files: {}, binary: {} };
  for (const [path, bytes] of Object.entries(files))
    addBundleFile(packed, path, bytes);
  return Object.keys(packed.binary).length > 0
    ? packed
    : { files: packed.files };
}

/** The project as project.json: its documents, and the materials when they are embedded. */
function projectFile(
  record: ProjectRecord,
  documents: readonly ExportedDocument[],
  materials?: readonly AttachedMaterial[],
): ProjectExport {
  return ProjectExport.assert({
    format: "corbits-builder.project",
    version: 1,
    title: record.title,
    documents: documents
      .filter(({ artifact }) => !isOption(artifact))
      .map(({ artifact, version, content, files }) => ({
        kind: artifact.kind,
        title: artifact.title,
        content,
        approved: artifact.approvedVersion === version,
        filedAs: { artifactId: artifact.artifactId, version },
        ...(files ? { files: packedFiles(files) } : {}),
      })),
    ...(materials
      ? {
          materials: materials.map(({ name, bytes, mediaType }) => ({
            title: name,
            content: materialContent(bytes, mediaType),
          })),
        }
      : {}),
  });
}

/**
 * Project zip archive: project.json, then planning/, design/ and build/ as the sections ask. A
 * document saved as a folder has its files beside its text. The person's attached files are in
 * planning/ and embedded in project.json, or only in a folder of their own when kept `apart`.
 */
export async function projectArchive(
  core: Core,
  record: ProjectRecord,
  data: ProjectData,
  sections: readonly ExportSection[],
  appVersion: number | undefined,
  attachments: "embedded" | "apart" = "embedded",
): Promise<Map<string, string | Uint8Array<ArrayBuffer>>> {
  const materials = sections.includes("planning")
    ? await attached(core, record.projectId, data)
    : [];
  const documents = await exportedDocuments(
    core,
    record,
    data,
    sections,
    appVersion,
  );
  const files = new Map<string, string | Uint8Array<ArrayBuffer>>([
    [
      PROJECT_FILE,
      JSON.stringify(
        projectFile(
          record,
          documents,
          attachments === "embedded" ? materials : undefined,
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
      if (isContainedPath(path) && !namesGit(path))
        files.set(
          `${directory}/${path}`,
          typeof data === "string" ? data : new Uint8Array(data),
        );
  };
  const options = new Set<string>();
  const planned = new Map<string, number>();
  for (const { artifact, section, content, files: own } of documents) {
    if (section === "build")
      add(
        "build",
        Object.fromEntries(bundleFiles(AppBundle.assert(JSON.parse(content)))),
      );
    else if (section === "design")
      add(
        artifact.kind === "design"
          ? "design"
          : `design/options/${uniqueName(artifact.title, options)}`,
        own ?? { "DESIGN.md": content },
      );
    else {
      // Only plain files share a kind, so the later ones are numbered.
      const count = (planned.get(artifact.kind) ?? 0) + 1;
      planned.set(artifact.kind, count);
      const path = `planning/${artifact.kind}${count === 1 ? "" : `-${String(count)}`}`;
      if (content !== "") files.set(`${path}.md`, content);
      if (own) add(path, own);
    }
  }
  for (const { name, bytes } of materials)
    files.set(
      attachments === "embedded"
        ? `planning/materials/${name}`
        : `${ATTACHMENTS_DIRECTORY}/${besideMark(name)}`,
      bytes,
    );
  return files;
}

// An attached .gitignore would take the place of the mark that keeps git out of the folder, and a
// .git would name a repository. No attached file is ever named this way, since a name keeps no stem
// without a letter or digit.
const besideMark = (name: string) =>
  /^\.git(ignore)?$/i.test(name) ? `_${name}` : name;
const withoutMark = (name: string) =>
  /^_\.git(ignore)?$/i.test(name) ? name.slice(1) : name;

/**
 * Writes a folder project's documents into the folder it works in, laid out as its export lays them
 * out with the attached files apart, and removes whatever else is there. Files already as they
 * should be are left alone. Design options stay out, since the project file leaves them out and an
 * import could not bring them back. Fails without changing anything while the folder's
 * builder-documents is not Builder's, and nothing is written or removed through a link.
 */
export async function fileDocuments(
  core: Core,
  record: ProjectRecord,
  data: ProjectData,
  appFolder: () => string,
): Promise<void> {
  const files = new Map<string, string | Uint8Array<ArrayBuffer>>([
    // Before the files it keeps out of git.
    [ATTACHMENTS_MARK, BOOKKEEPING_MARK],
    ...(await projectArchive(
      core,
      record,
      {
        ...data,
        artifacts: data.artifacts.filter((artifact) => !isOption(artifact)),
      },
      ["planning", "design"],
      undefined,
      "apart",
    )),
  ]);
  const folder = appFolder();
  const root = join(folder, DOCUMENTS_DIRECTORY);
  if ((await documentsIn(folder)) === undefined)
    throw new Error(`${root} is not Builder's`);
  // First, so a name that changed only in case is not removed after it is written.
  await removeOthers(root, "", files);
  const projectJson = Buffer.from(files.get(PROJECT_FILE) ?? "");
  files.delete(PROJECT_FILE);
  if (!(await holds(root, PROJECT_FILE, projectJson))) {
    // The project file is what shows the folder is Builder's, so it goes before the documents and is
    // never there half written.
    try {
      await safeWriteInside(root, STAGED_PROJECT_FILE, projectJson);
      await rename(join(root, STAGED_PROJECT_FILE), join(root, PROJECT_FILE));
    } catch (cause) {
      await safeRemoveInside(root, STAGED_PROJECT_FILE);
      throw cause;
    }
  }
  for (const [path, data] of files)
    if (!(await holds(root, path, Buffer.from(data))))
      await safeWriteInside(root, path, data);
}

async function holds(root: string, path: string, bytes: Uint8Array) {
  const held = await safeReadInside(root, path);
  return held !== undefined && Buffer.compare(held, bytes) === 0;
}

/** Removes every file under root/directory that `kept` does not name, and the folders that empties. */
async function removeOthers(
  root: string,
  directory: string,
  kept: ReadonlyMap<string, unknown>,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(join(root, directory), { withFileTypes: true });
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT")) return;
    throw cause;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await removeOthers(root, path, kept);
      await rmdir(join(root, path)).catch((cause: unknown) => {
        if (!isErrnoCode(cause, "ENOTEMPTY")) throw cause;
      });
    } else if (!entry.isFile() || !kept.has(path))
      await safeRemoveInside(root, path);
  }
}

/** What a folder project's builder-documents depends on, which changes when any of it does. */
const documentsSignature = (record: ProjectRecord, data: ProjectData) =>
  JSON.stringify([
    record.title,
    data.artifacts
      .filter(
        (artifact) =>
          exportSection(artifact.kind) !== "build" && !isOption(artifact),
      )
      .map(({ artifactId, title, versions, approvedVersion }) => [
        artifactId,
        title,
        versions.at(-1)?.version,
        approvedVersion,
      ]),
  ]);

/**
 * Files a project's documents into its folder each time it is called and they have changed since it
 * last did. One write runs at a time, and calls made meanwhile share the next. The promise settles
 * once the documents are filed or the write has failed, which the next call tries again.
 */
export function documentsFiler(
  core: Core,
  record: ProjectRecord,
  data: () => ProjectData,
  appFolder: () => string,
): () => Promise<void> {
  let filed: string | undefined;
  let busy = false;
  let latest = Promise.resolve();
  const run = async () => {
    busy = true;
    try {
      for (;;) {
        const now = documentsSignature(record, data());
        if (now === filed) return;
        await fileDocuments(core, record, data(), appFolder);
        filed = now;
      }
    } catch (cause) {
      process.stderr.write(
        `Documents of ${record.projectId} were not written into its folder: ${String(cause)}\n`,
      );
    } finally {
      busy = false;
    }
  };
  return () => {
    if (!busy) latest = run();
    return latest;
  };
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

const PACKAGE_MANIFEST = "manifest.json";

/**
 * A package's files with its manifest naming each document it was made from as this project files it.
 * A version the exported project no longer held as current is not here to name, and stays as it was.
 */
function withFiledSources(
  files: AppFiles,
  filed: ReadonlyMap<string, FiledArtifact>,
): Record<string, string | Uint8Array> {
  const own = Object.fromEntries(files);
  const manifest = PackageManifest(
    new TextDecoder().decode(files.get(PACKAGE_MANIFEST)),
  );
  if (manifest instanceof type.errors) return own;
  const sources = manifest.sources.map((source) => {
    const here = filed.get(filedKey(source));
    return here
      ? {
          ...source,
          artifactId: here.artifactId,
          version: here.version,
          sha256: here.sha256,
        }
      : source;
  });
  return {
    ...own,
    [PACKAGE_MANIFEST]: JSON.stringify({ ...manifest, sources }, null, 1),
  };
}

const filedKey = (filed: { artifactId: string; version: number }) =>
  `${filed.artifactId}\0${String(filed.version)}`;

type NamedFile = { name: string; bytes: Uint8Array };

/** What an import files, wherever its project file came from. */
type ImportSource = {
  file: ProjectExport;
  omitted: string[];
  /** Attached files besides the ones the project file embeds. */
  attachments: readonly NamedFile[];
  /** The folder the project file was read from, which the new project works in, and its mode. */
  appFolder?: ProjectFolderImport["appFolder"];
  /** The folder holds code, and the project file neither says what problem it solves nor what it must do. */
  undocumentedCode?: boolean;
  /** The person's own first message. */
  problemStatement?: string;
};

function fileSource(body: unknown): ImportSource | Response {
  const read = readProjectImport(body);
  return read instanceof type.errors
    ? refuse(400, "invalid_project_import", read.summary)
    : { ...read, attachments: [] };
}

/**
 * The project file a folder holds. Anything on the person's machine can change that file, and an
 * approval is a decision the server recorded, so no document in it counts as approved. The folder
 * itself is the app.
 */
async function folderSource(
  body: ProjectFolderImport,
  records: readonly ProjectRecord[],
  dataDirectory: string,
): Promise<ImportSource | Response> {
  const checked = await checkAppFolder(
    body.appFolder.path,
    records,
    dataDirectory,
  );
  if ("refused" in checked) return refuseFolder(checked);
  const { path, project } = checked;
  if (!project)
    return refuse(
      409,
      "project_file_missing" satisfies FolderImportRefusal,
      "This folder holds no Builder project file.",
    );
  return {
    file: {
      ...project,
      documents: project.documents
        .filter(({ kind }) => kind !== APP_KIND)
        .map((document) => ({ ...document, approved: false })),
    },
    omitted: [],
    attachments: await attachmentsIn(join(path, DOCUMENTS_DIRECTORY)),
    appFolder: { ...body.appFolder, path },
    undocumentedCode:
      !project.documents.some(
        ({ kind }) =>
          kind === "problem_brief" || kind === "product_requirements",
      ) && (await holdsPersonsFiles(path)),
    problemStatement: body.problemStatement,
  };
}

/** The attached files kept beside a folder's documents; none in a clone, as git ignores them. */
async function attachmentsIn(documents: string): Promise<NamedFile[]> {
  let names: string[];
  try {
    names = await readdir(join(documents, ATTACHMENTS_DIRECTORY));
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT") || isErrnoCode(cause, "ENOTDIR"))
      return [];
    throw cause;
  }
  const files: NamedFile[] = [];
  for (const name of names.sort()) {
    const path = join(ATTACHMENTS_DIRECTORY, name);
    if (path === ATTACHMENTS_MARK || name === ".DS_Store") continue;
    const bytes = await safeReadInside(documents, path);
    if (bytes) files.push({ name: withoutMark(name), bytes });
  }
  return files;
}

/** Files an imported project's documents and materials into a project no session has opened yet. */
async function fileImport(
  core: Core,
  project: Project,
  inputs: string,
  { file, attachments }: ImportSource,
) {
  const filed = new Map<string, FiledArtifact>();
  const isPackage = ({ files }: ProjectExport["documents"][number]) =>
    files?.files[PACKAGE_MANIFEST] !== undefined;
  // A package comes after the documents its manifest names.
  for (const { approved, files, filedAs, ...document } of [
    ...file.documents.filter((each) => !isPackage(each)),
    ...file.documents.filter(isPackage),
  ]) {
    const kept = await project.file({
      ...document,
      ...(files
        ? {
            files: await fileContents(
              core,
              project.id,
              withFiledSources(bundleFiles(files), filed),
            ),
          }
        : {}),
    });
    if (filedAs) filed.set(filedKey(filedAs), kept);
    if (approved) await project.approve(kept.artifactId, kept.version);
  }
  const names = new Set<string>();
  const materials: NamedFile[] = (file.materials ?? []).map(
    ({ title, content }) => ({ name: title, bytes: materialBytes(content) }),
  );
  for (const { name: title, bytes } of [...materials, ...attachments]) {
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
  const files = await projectArchive(core, record, data, sections, appVersion);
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
    app && (await artifactReader(core, record.projectId).app(app, version));
  if (!read)
    return refuse(
      404,
      "app_not_filed",
      version === undefined
        ? "No app is saved for this project yet."
        : "No app version of that number is filed.",
    );
  const name = downloadName(record.title);
  const files = Array.from(read.files, ([path, data]) => ({ path, data }))
    .filter(({ path }) => isContainedPath(path))
    .map(({ path, data }) => ({ path: `${name}/${path}`, data }));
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
  const body = await readJsonBody(request, MAX_PROJECT_FILE_BYTES);
  const folderImport = ProjectFolderImport(body);
  const read =
    folderImport instanceof type.errors
      ? fileSource(body)
      : await folderSource(folderImport, store.state.projects, dataDirectory);
  if (read instanceof Response) return read;
  const kinds = read.file.documents
    .map((document) => document.kind)
    .filter((kind) => kind !== FILE_KIND);
  if (new Set(kinds).size !== kinds.length)
    return refuse(
      400,
      "duplicate_document_kind" satisfies FolderImportRefusal,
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
    const runIds = await core
      .listRunsByProject(projectId)
      .catch(() => [] as readonly string[]);
    for (const runId of runIds) {
      await core.deleteRun(runId).catch(() => {});
    }
    await deleteProjectData(projectId).catch(() => {});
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
      core,
      project,
      inputsOf(dataDirectory, projectId),
      read,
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
                read.undocumentedCode ? WORDING.existingCode : WORDING.imported,
                materials.length > 0 ? WORDING.materialNote(materials) : "",
                "",
                read.problemStatement ?? "",
              ]
                .join("\n")
                .trim(),
              ...(read.appFolder ? { appFolder: read.appFolder } : {}),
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
    const data = await readExistingProjectData(record.projectId, core);
    const materials = sections.includes("planning")
      ? await attached(core, record.projectId, data)
      : [];
    return json(
      projectFile(
        record,
        await exportedDocuments(core, record, data, sections),
        materials,
      ),
    );
  });

  router.get(`${P}/export/archive`, async (_request, params, url) => {
    const record = recordOf(params);
    if (!record)
      return refuse(404, "project_not_found", WORDING.projectMissing);
    return exportArchiveResponse(record, url, core);
  });

  // App archive download: one filed app version, the latest without ?version, under one folder named
  // after the project.
  router.get(`${P}/app/archive`, async (_request, params, url) => {
    const record = recordOf(params);
    if (!record)
      return refuse(404, "project_not_found", WORDING.projectMissing);
    return appArchiveResponse(record, url, core);
  });

  // Approval package zip: the presenter's saved folder at that version, the documents its
  // manifest names at the versions it names, and a README; for one reviewer, named for them.
  router.get(`${P}/packages/:version/zip`, async (_request, params, url) => {
    const record = recordOf(params);
    if (!record)
      return refuse(404, "project_not_found", WORDING.projectMissing);
    return packageZipResponse(record, params["version"], url, core);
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
