import { type } from "arktype";
import { ApproachesMeta } from "./approaches.ts";
import { AppBundle, DesignBundle } from "./artifact.ts";
import { ProjectExport } from "./project.ts";
import {
  addBundleFile,
  bundleContent,
  holdsApp,
  utf8Length,
} from "./app-files.ts";
import {
  DESIGN_DIRECTORIES,
  DOCUMENT_LABELS,
  EXPORT_APP_DIRECTORY,
  Files,
  PROJECT_FILE,
  REPOSITORY_DOCUMENT_KINDS,
  ROOT_NOTE,
  TEXT_KINDS,
  TEXT_PATHS,
  TITLE_MAX,
  basename,
  documentTitle,
  excludedPath,
  gitignored,
  humanize,
  joined,
  nonEmpty,
  parseJson,
  suggestedReason,
  under,
  within,
  type Found,
  type RepositoryDocument,
  type RepositoryDocumentKind,
  type RepositoryFile,
  type RepositoryImport,
  type RepositoryImportOptions,
  type RepositoryImportReport,
  type TextKind,
} from "./repository-import-helpers.ts";

export {
  DOCUMENT_LABELS,
  REPOSITORY_DOCUMENT_KINDS,
  describeRepositoryImport,
  documentTitle,
  humanize,
  looksSecret,
  suggestedReason,
  type RepositoryDocument,
  type RepositoryDocumentKind,
  type RepositoryFile,
  type RepositoryImport,
  type RepositoryImportOptions,
  type RepositoryImportReport,
  type SuggestedReason,
} from "./repository-import-helpers.ts";

// A person's own directory, usually a git repository, read as the project file the import takes,
// as if Builder had made the project: the code becomes the app document, and the planning
// documents and the design are taken from wherever the directory keeps them. The report names
// each document Builder expects that the directory lacks, for the coordinator to write with the
// person once the project exists, or for whoever runs the import to draft first.

// A root project.json in Builder's own format, as a Builder export unpacked into a repository has.
async function readProjectFile(
  files: Files,
): Promise<ProjectExport | undefined> {
  const file = ProjectExport(parseJson(await files.text(PROJECT_FILE)));
  return file instanceof type.errors ? undefined : file;
}

async function textDocument(
  files: Files,
  kind: TextKind,
  path: string,
): Promise<Found | undefined> {
  const content = await files.text(path);
  if (!content?.trim()) return undefined;
  const document: RepositoryDocument = {
    kind,
    title: documentTitle(content, DOCUMENT_LABELS[kind]),
    content,
    approved: false,
  };
  if (kind === "approaches") {
    const meta = parseJson(await files.text(path.replace(/\.md$/, ".json")));
    if (meta !== undefined) document.approaches = ApproachesMeta.assert(meta);
  }
  return { document, source: path };
}

// The design bundle kept under a directory: DESIGN.md and designs/ with index.html, as the
// designer files it, with every other text file beneath the directory alongside.
async function designDocument(
  files: Files,
  directory: string,
): Promise<Found | undefined> {
  const source = joined(directory, "DESIGN.md");
  if (!files.has(source) || !files.has(joined(directory, "designs/index.html")))
    return undefined;
  const bundled: Record<string, string> = {};
  for (const path of files.paths()) {
    if (!under(directory, path) || excludedPath(within(directory, path)))
      continue;
    const text = await files.text(path);
    if (text !== undefined) bundled[within(directory, path)] = text;
  }
  const bundle = DesignBundle({ files: bundled });
  if (bundle instanceof type.errors) return undefined;
  return {
    document: {
      kind: "design",
      title: documentTitle(
        bundle.files["DESIGN.md"] ?? "",
        DOCUMENT_LABELS.design,
      ),
      content: JSON.stringify(bundle),
      approved: false,
    },
    source,
  };
}

type Context = {
  files: Files;
  drafts: Files;
  projectFile: ProjectExport | undefined;
  options: RepositoryImportOptions;
};

const fromProjectFile = (
  { projectFile }: Context,
  kind: RepositoryDocumentKind,
): Found | undefined => {
  const document = projectFile?.documents.find((entry) => entry.kind === kind);
  return document ? { document, source: PROJECT_FILE } : undefined;
};

const asDraft = (found: Found | undefined) =>
  found ? { ...found, source: `drafts/${found.source}` } : undefined;

// Text documents and the design in order of standing: the person's drafts, then Builder's own
// project file, then the files kept at the paths a Builder export, a seed fixture or a coder
// workspace uses.
async function readDocuments(
  context: Context,
): Promise<Map<RepositoryDocumentKind, Found>> {
  const { files, drafts } = context;
  const documents = new Map<RepositoryDocumentKind, Found>();
  const first = async (
    source: Files,
    kind: TextKind,
    paths: readonly string[],
  ) => {
    for (const path of paths) {
      const found = await textDocument(source, kind, path);
      if (found) return found;
    }
    return undefined;
  };
  for (const kind of TEXT_KINDS) {
    const found =
      asDraft(
        await first(drafts, kind, [`planning/${kind}.md`, `${kind}.md`]),
      ) ??
      fromProjectFile(context, kind) ??
      (await first(files, kind, TEXT_PATHS[kind]));
    if (found) documents.set(kind, found);
  }
  let design =
    asDraft(await designDocument(drafts, "design")) ??
    fromProjectFile(context, "design");
  for (const directory of DESIGN_DIRECTORIES)
    design ??= await designDocument(files, directory);
  if (design) documents.set("design", design);
  return documents;
}

type AppReading = {
  found?: Found | undefined;
  app?: RepositoryImportReport["app"];
  suggested: RepositoryImportReport["suggested"];
};

const count = (bundle: AppBundle) =>
  Object.keys(bundle.files).length +
  (bundle.binary ? Object.keys(bundle.binary).length : 0);

// Whether a path of the directory is one Builder read as a document: a text document (with the
// approaches' .json beside it) or a file under the design's directory.
function readAsDocument(
  documents: ReadonlyMap<RepositoryDocumentKind, Found>,
): (path: string) => boolean {
  const sources = [...documents.values()].map(({ source }) => source);
  return (path) =>
    sources.some(
      (source) =>
        source === path ||
        source === path.replace(/\.json$/, ".md") ||
        (basename(source) === "DESIGN.md" &&
          under(source.slice(0, -"/DESIGN.md".length), path)),
    );
}

// The app is the directory's code as it is now, whatever it is written in: every file from the
// root, or from build/ in an unpacked Builder export, with any files drafted under app/ laid
// over it, so the directory's files stand over the project file's. Builder's own documents alone
// are not an app.
async function readApp(
  context: Context,
  isDocument: (path: string) => boolean,
): Promise<AppReading> {
  const { files, drafts, projectFile, options } = context;
  const root = projectFile ? EXPORT_APP_DIRECTORY : "";
  const ignored =
    options.gitignore === false ? () => false : await gitignored(files);
  const exclude = options.exclude ?? new Set<string>();
  const paths = files
    .paths()
    .filter(
      (path) =>
        under(root, path) &&
        !exclude.has(path) &&
        !excludedPath(within(root, path)) &&
        !ignored(path),
    );
  const overlayPaths = drafts.paths().filter((path) => under("app", path));
  const fromDirectory = holdsApp(
    paths
      .filter((path) => !isDocument(path))
      .map((path) => within(root, path))
      .filter((path) => !ROOT_NOTE.test(path)),
  );
  if (
    !fromDirectory &&
    !holdsApp(overlayPaths.map((path) => within("app", path)))
  ) {
    const filed = fromProjectFile(context, "app");
    if (!filed) return { suggested: [] };
    const bundle = AppBundle.assert(JSON.parse(filed.document.content));
    const bytes = utf8Length(filed.document.content);
    return {
      found: filed,
      app: { root: PROJECT_FILE, files: count(bundle), bytes },
      suggested: [],
    };
  }
  const collected: Required<AppBundle> = { files: {}, binary: {} };
  const suggested: RepositoryImportReport["suggested"] = [];
  if (fromDirectory)
    for (const path of paths) {
      const reason = suggestedReason(path);
      if (reason) suggested.push({ path, reason });
      addBundleFile(
        collected,
        within(root, path),
        await files.byPath.get(path)!.bytes(),
      );
    }
  for (const path of overlayPaths)
    addBundleFile(
      collected,
      within("app", path),
      await drafts.byPath.get(path)!.bytes(),
    );
  const source = fromDirectory ? root || "." : "drafts/app";
  const { bundle, content } = bundleContent(collected);
  return {
    found: {
      document: {
        kind: "app",
        title: DOCUMENT_LABELS.app,
        content,
        approved: false,
      },
      source,
    },
    app: { root: source, files: count(bundle), bytes: utf8Length(content) },
    suggested,
  };
}

// The title given, else the project file's, else the directory's name.
function readTitle({ projectFile, options }: Context): string {
  const given = options.title?.trim();
  if (given) return given.slice(0, TITLE_MAX);
  if (projectFile) return projectFile.title;
  return humanize(nonEmpty(options.name?.trim()) ?? "Project").slice(
    0,
    TITLE_MAX,
  );
}

/** Reads a directory's files as a Builder project file and reports what it holds and lacks. */
export async function readRepository(
  files: readonly RepositoryFile[],
  options: RepositoryImportOptions = {},
): Promise<RepositoryImport> {
  const context: Context = {
    files: new Files(files),
    drafts: new Files(options.drafts),
    projectFile: undefined,
    options,
  };
  context.projectFile = await readProjectFile(context.files);
  const documents = await readDocuments(context);
  const app = await readApp(context, readAsDocument(documents));
  if (app.found) documents.set("app", app.found);
  const title = readTitle(context);
  const approve = options.approve;
  const warnings: string[] = [];
  if (approve !== undefined && approve !== "all")
    for (const kind of approve)
      if (!documents.has(kind))
        warnings.push(`${kind} was to be approved but was not found`);
  const approved = (kind: RepositoryDocumentKind) =>
    approve === "all" || approve?.includes(kind) === true;
  const list = REPOSITORY_DOCUMENT_KINDS.flatMap((kind) => {
    const entry = documents.get(kind);
    if (!entry) return [];
    return [{ ...entry.document, approved: approved(kind) }];
  });
  const file = ProjectExport.assert({
    format: "corbits-builder.project",
    version: 1,
    title,
    documents: list,
  });
  const found: RepositoryImportReport["found"] = {};
  for (const [kind, entry] of documents) found[kind] = entry.source;
  return {
    file,
    report: {
      title,
      found,
      missing: REPOSITORY_DOCUMENT_KINDS.filter((kind) => !documents.has(kind)),
      app: app.app,
      suggested: app.suggested,
      warnings,
    },
  };
}
