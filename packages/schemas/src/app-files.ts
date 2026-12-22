import { type } from "arktype";
import ignore from "ignore";
import { AppBundle } from "./artifact.ts";

// The rules for which of a workspace's or a repository's files are the app's, and how they are
// packed as an app document. The server packs a coder's workspace with them, the UI and the import
// script pack a person's own repository with them, so the three agree on what leaves out.

// The response header that names the version of an app download, in the form a check reads the
// saved app's version: the commit, or v<N> for a filed version. It arrives with the files, so
// whoever publishes them knows their version without asking again.
export const APP_VERSION_HEADER = "x-builder-app-version";

function hasUnsafePathChar(path: string): boolean {
  for (let index = 0; index < path.length; index += 1) {
    const code = path.charCodeAt(index);
    if (code === 0x5c || code < 0x20) return true;
  }
  return false;
}

// The path from the app's root of a folder or file that a build of the app may return. The caller
// chooses it, so it may not leave the app, start at the machine's root, or contain a segment the
// server would read differently from the caller.
export const AppBuildPath = type("0 < string <= 256").narrow(
  (path, ctx) =>
    (!hasUnsafePathChar(path) &&
      path
        .split("/")
        .every(
          (segment) => segment !== "" && segment !== "." && segment !== "..",
        )) ||
    ctx.mustBe(
      "a path inside the app without a leading or trailing slash, empty, . or .. segments, backslashes or control characters",
    ),
);
// A build of the saved app returns one to eight folders or files, not the whole app.
export const AppBuildPaths = AppBuildPath.array()
  .atLeastLength(1)
  .atMostLength(8);

// The codes the server refuses a build of the saved app with when the cause is the app or its project,
// not the server. Each comes in a 4xx response, and the caller reads only the code.
export const AppBuildRefusal = type.enumerated(
  "app_not_filed",
  "stack_production_missing",
  "invalid_stack_production",
  "app_command_running",
  "install_failed",
  "build_failed",
  "build_timed_out",
  "build_path_missing",
  "build_path_is_link",
  "build_output_too_large",
);
export type AppBuildRefusal = typeof AppBuildRefusal.infer;

// The files a run saves into the folder its action can write to: each file's text by its path inside
// that folder.
export const AppFolderSave = type({
  "+": "reject",
  files: type({ "[string]": "string" }).narrow((files, ctx) => {
    const paths = Object.keys(files);
    return (
      (paths.length > 0 && paths.every((path) => AppBuildPath.allows(path))) ||
      ctx.mustBe("files, each by a plain path inside the folder")
    );
  }),
});

// The saved app's version once the files are saved, as the saved app's archive names it.
export const AppFolderSaved = type({ version: "string" });

// Why the server refuses to save a run's files into its folder: the run's action can write to none, there is no saved app,
// or a code-writing run is working and could not push over a commit made under it.
export const AppFolderRefusal = type.enumerated(
  "folder_not_writable",
  "app_not_filed",
  "app_being_written",
);
export type AppFolderRefusal = typeof AppFolderRefusal.infer;

// A warmed designer or coder workspace holds the filed documents it works from here.
export const INPUTS_DIRECTORY = ".inputs";
export const SCRATCH_DIRECTORY = ".scratch";
// The design an app is built to, written from filed documents.
export const BUILDER_DIRECTORY = ".builder";
// An agent's skills, beside its inputs.
export const SKILLS_DIRECTORY = ".skills";

// The folders Builder writes into an app's workspace for its own work; none is part of the app.
export const BOOKKEEPING_DIRECTORIES = [
  BUILDER_DIRECTORY,
  INPUTS_DIRECTORY,
  SCRATCH_DIRECTORY,
  SKILLS_DIRECTORY,
] as const;

// The .gitignore Builder writes into each of its working folders in a folder of the person's, so git
// leaves the folder out wherever the repository's root is. Its exact text is also how Builder knows
// a working folder is its own.
export const BOOKKEEPING_MARK = "# Corbits Builder working folder\n*\n";

// Where a folder project keeps a copy of its documents, for git to track with the code.
export const DOCUMENTS_DIRECTORY = "builder-documents";
// A project as one file: an export has it at its root, a folder project in its documents.
export const PROJECT_FILE = "project.json";
// What no sandboxed command may write in a folder of the person's.
export const PROTECTED_PATHS = [".git", DOCUMENTS_DIRECTORY] as const;

// Why the server refuses a folder as a new project's place of work: it does not take folders, the
// path names no folder, the folder is the home folder or holds it, it overlaps the server's own data
// or another project's folder, the server's user cannot write in it, or it holds a folder named like
// one of Builder's that Builder did not make. A projects folder, which new folders are made in, is
// also refused outside the home folder.
export const AppFolderAdmissionRefusal = type.enumerated(
  "unsupported_server",
  "missing",
  "not_directory",
  "home_or_ancestor",
  "outside_home",
  "overlaps_data",
  "overlaps_project",
  "not_writable",
  "not_builders",
);
export type AppFolderAdmissionRefusal = typeof AppFolderAdmissionRefusal.infer;

// Why the server refuses to import a folder as a project: its documents hold no project file, or the
// project file holds two documents of one kind.
export const FolderImportRefusal = type.enumerated(
  "project_file_missing",
  "duplicate_document_kind",
);
export type FolderImportRefusal = typeof FolderImportRefusal.infer;

// The directories that are no part of any app: installs and builds are rebuilt by setup and
// check-app, and the rest are git's and Builder's. A folder project's documents are left out by
// `inDocuments`, since any other app may have a folder of that name.
export const EXCLUDED_DIRECTORIES: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  ".git",
  ...BOOKKEEPING_DIRECTORIES,
]);

/** Whether a path from a folder project's root is in the documents Builder keeps there. */
export const inDocuments = (path: string) =>
  path === DOCUMENTS_DIRECTORY || path.startsWith(`${DOCUMENTS_DIRECTORY}/`);

const NON_APP_DOCS: ReadonlySet<string> = new Set([
  "ACCEPTANCE.md",
  "README.md",
]);

/**
 * Whether a workspace path points only to a non-app doc (ACCEPTANCE.md, README.md) or throwaway
 * .scratch/ file, resolving "." and ".." without node:path so browser and server share one check.
 * Excludes .builder/, dist/, etc. so designer edits and build outputs still invalidate checks.
 */
export function isNonAppPath(rawPath?: string): boolean {
  if (!rawPath) return false;
  const resolved: string[] = [];
  for (const part of rawPath.replaceAll("\\", "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) return false;
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  if (resolved.length === 0) return false;
  return (
    resolved.slice(0, -1).includes(SCRATCH_DIRECTORY) ||
    NON_APP_DOCS.has(resolved.at(-1) ?? "")
  );
}

// Secrets (environment files, keys, registry credentials) and local databases never leave the
// workspace; an example environment file holds no secret and documents the app's settings.
const EXCLUDED_FILE =
  /^(\.env(\..*)?|\.npmrc|\.dev\.vars|.*\.(db|db-wal|db-shm|pem|key|p12)|.*\.sqlite.*)$/;
export const excludedFile = (name: string) => {
  const lower = name.toLowerCase();
  return lower !== ".env.example" && EXCLUDED_FILE.test(lower);
};

// An app repository begins with a commit holding only a .gitignore, which a fresh workspace checks
// out, and Finder leaves a .DS_Store in any folder it shows, so a workspace or a repository holds an
// app once it holds any other path, whatever the app is written in.
export const holdsApp = (paths: readonly string[]) =>
  paths.some((path) => !/^\.gitignore$|(^|\/)\.DS_Store$/.test(path));

// Byte-order marks stay in the text, so a file reads back exactly as it was.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

/** The bytes a string takes as UTF-8. */
export const utf8Length = (text: string) => encoder.encode(text).length;

// Base64 without Buffer, so a browser packs an app the same way the server does.
const CHUNK = 0x8000;
export function base64Encode(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += CHUNK)
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  return btoa(binary);
}
export function base64Decode(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
  return bytes;
}

// Keeps a UTF-8 file as text and any other base64-encoded under binary.
export function addBundleFile(
  bundle: Required<AppBundle>,
  path: string,
  bytes: Uint8Array,
) {
  try {
    bundle.files[path] = utf8.decode(bytes);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    bundle.binary[path] = base64Encode(bytes);
  }
}

// A bundle's files as they are written to disk: text as is, binaries decoded.
export function bundleFiles(bundle: {
  files: Readonly<Record<string, string>>;
  binary?: Readonly<Record<string, string>>;
}): Record<string, string | Uint8Array> {
  const files: Record<string, string | Uint8Array> = { ...bundle.files };
  if (bundle.binary)
    for (const [path, data] of Object.entries(bundle.binary))
      files[path] = base64Decode(data);
  return files;
}

// Keys in order, so the same files always make the same content and an unchanged app files nothing.
const sorted = (record: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(record).sort(([a], [b]) => {
      if (a < b) return -1;
      return a > b ? 1 : 0;
    }),
  );

// Collected files as an app bundle and its document content. An app is as large as it is: a
// resource that runs out on the way, such as memory or a request body, reports its own error.
export function bundleContent(collected: Required<AppBundle>) {
  const files = sorted(collected.files);
  const binary = sorted(collected.binary);
  const bundle = AppBundle(
    Object.keys(binary).length ? { files, binary } : { files },
  );
  if (bundle instanceof type.errors)
    throw new Error("invalid_app: " + bundle.summary);
  return { bundle, content: JSON.stringify(bundle) };
}

/** A .gitignore's text and the folder that holds it, from the root the paths are given from ("" for the root itself). */
export type GitignoreFile = { base: string; text: string };

// A nested .gitignore's line as the root's would say it.
function fromRoot(line: string, base: string): string {
  const negated = line.startsWith("!");
  const pattern = (negated ? line.slice(1) : line).replace(/^\\(?=[!#])/, "");
  const folder = base.replace(/[\\*[]/g, "\\$&");
  // A slash before the end ties a pattern to its .gitignore's folder; any other matches at any depth.
  const place = /\/(?!\s*$)/.test(pattern) ? "" : "**/";
  return `${negated ? "!" : ""}/${folder}/${place}${pattern.replace(/^\//, "")}`;
}

/**
 * Whether a folder's .gitignore files leave out a path, or a folder on the way to it, as git would:
 * the deepest file with a matching rule decides, by its last one, and nothing inside a folder left
 * out is taken back. A path is a file unless `directory` is set, since a rule such as `build/`
 * leaves out only a folder.
 */
export function gitignoreRules(
  files: readonly GitignoreFile[],
): (path: string, directory?: boolean) => boolean {
  // One list, a folder's rules after those of the folders above it, since the last match decides.
  const rules = ignore();
  for (const { base, text } of files.toSorted(
    (a, b) => a.base.length - b.base.length,
  ))
    rules.add(
      base === ""
        ? text
        : text
            .split(/\r?\n/)
            .filter((line) => !/^(#|!?\s*$)/.test(line))
            .map((line) => fromRoot(line, base)),
    );
  return (path, directory = false) =>
    rules.ignores(directory ? `${path}/` : path);
}
