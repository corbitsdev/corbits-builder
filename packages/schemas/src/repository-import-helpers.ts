import ignore, { type Ignore } from "ignore";
import type { ProjectExport } from "./project.ts";
import { EXCLUDED_DIRECTORIES, excludedFile } from "./app-files.ts";

export const REPOSITORY_DOCUMENT_KINDS = [
  "problem_brief",
  "constraints",
  "approaches",
  "product_requirements",
  "design",
  "build_plan",
  "app",
] as const;
export type RepositoryDocumentKind = (typeof REPOSITORY_DOCUMENT_KINDS)[number];
export type TextKind = Exclude<RepositoryDocumentKind, "design" | "app">;

export const DOCUMENT_LABELS: Record<RepositoryDocumentKind, string> = {
  problem_brief: "Problem brief",
  constraints: "Constraints",
  approaches: "Approaches",
  product_requirements: "Product requirements",
  design: "Design",
  build_plan: "Build plan",
  app: "App",
};

// Where a directory may keep each text document: an unpacked Builder export (planning/), the
// layout of Builder's seed fixtures (docs/) and a coder workspace's inputs (.inputs/).
export const TEXT_PATHS: Record<TextKind, readonly string[]> = {
  problem_brief: [
    "planning/problem_brief.md",
    "docs/problem_brief.md",
    ".inputs/brief.md",
  ],
  constraints: [
    "planning/constraints.md",
    "docs/constraints.md",
    ".inputs/constraints.md",
  ],
  approaches: [
    "planning/approaches.md",
    "docs/approaches.md",
    ".inputs/approaches.md",
  ],
  product_requirements: [
    "planning/product_requirements.md",
    "docs/product_requirements.md",
    ".inputs/requirements.md",
  ],
  build_plan: [
    "planning/build_plan.md",
    "docs/build_plan.md",
    ".inputs/build-plan.md",
  ],
};
export const TEXT_KINDS = Object.keys(TEXT_PATHS) as TextKind[];
// Where a directory may keep the design bundle: an unpacked export's design/ or a coder
// workspace's .builder/. Drafts keep it under design/.
export const DESIGN_DIRECTORIES = ["design", ".builder"];
export const PROJECT_FILE = "project.json";
// An unpacked Builder export keeps the app's source under build/, beside its project.json.
export const EXPORT_APP_DIRECTORY = "build";
export const TITLE_MAX = 512;
// Markdown or plain text at the root: notes, not code.
export const ROOT_NOTE = /^[^/]+\.(md|txt)$/i;
// A file whose name says it holds a secret and that is not source code, which the rules above
// do not already leave out: the person decides, it is only pointed at. Source files named for
// what they handle (password.ts, token.go) are the app's own.
const SECRET_NAME =
  /(secret|token|credential|password|passwd|private|(^|[-_.])key([-_.]|$))/i;
const SOURCE_EXTENSION =
  /\.(c|cc|cpp|cs|css|go|h|hpp|html|java|js|jsx|kt|m|mjs|cjs|php|py|rb|rs|scss|sh|sql|svelte|swift|ts|tsx|vue)$/i;
// Lockfiles of package managers the coder's sandbox does not run; it installs from bun.lock.
const FOREIGN_LOCKFILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
]);

export type RepositoryDocument = ProjectExport["documents"][number];

/** One file of the directory: its path relative to the directory, with / between parts. */
export type RepositoryFile = {
  path: string;
  size: number;
  bytes: () => Promise<Uint8Array>;
};

export type RepositoryImportOptions = {
  /** The directory's own name, the title of last resort. */
  name?: string | undefined;
  /** The project's title, over the one the directory suggests. */
  title?: string | undefined;
  /** The kinds the person approved, or every kind found. */
  approve?: readonly RepositoryDocumentKind[] | "all" | undefined;
  /** App paths to leave out, relative to the directory. */
  exclude?: ReadonlySet<string> | undefined;
  /**
   * Drafted documents, standing over the directory's: <kind>.md and approaches.json at the root
   * or under planning/, a design under design/, files to lay over the app under app/.
   */
  drafts?: readonly RepositoryFile[] | undefined;
  /** Whether the directory's .gitignore files apply; off when git listed the files itself. */
  gitignore?: boolean | undefined;
};

export type RepositoryImportReport = {
  title: string;
  /** Each kind found, with the path it came from. */
  found: Partial<Record<RepositoryDocumentKind, string>>;
  missing: RepositoryDocumentKind[];
  app?: { root: string; files: number; bytes: number } | undefined;
  /** App files the person would likely leave out, each with why, for them to decide. */
  suggested: { path: string; reason: SuggestedReason }[];
  warnings: string[];
};

/** Why a file is suggested for leaving out: it looks like a secret, or it is a lockfile of a package manager the sandbox does not run. */
export type SuggestedReason = "secret" | "lockfile";

export type RepositoryImport = {
  file: ProjectExport;
  report: RepositoryImportReport;
};

export type Found = { document: RepositoryDocument; source: string };

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const joined = (directory: string, path: string) =>
  directory ? `${directory}/${path}` : path;
export const under = (directory: string, path: string) =>
  directory ? path.startsWith(directory + "/") : true;
export const within = (directory: string, path: string) =>
  directory ? path.slice(directory.length + 1) : path;

export const nonEmpty = (value: string | undefined): string | undefined =>
  value !== undefined && value.length > 0 ? value : undefined;

/** The first Markdown heading, or the YAML front matter's name, names a document. */
export function documentTitle(content: string, fallback: string): string {
  const name = /^---\n(?:.*\n)*?name:\s*"?([^"\n]+?)"?\s*\n(?:.*\n)*?---/.exec(
    content,
  );
  const heading = /^#\s+(.+?)\s*#*\s*$/m.exec(content);
  const title =
    nonEmpty(name?.[1]?.trim()) ?? nonEmpty(heading?.[1]?.trim()) ?? fallback;
  return title.slice(0, TITLE_MAX);
}

/** A package or directory name as a title: "@acme/habit-tracker" becomes "Habit tracker". */
export function humanize(name: string): string {
  const words = name
    .replace(/^@[^/]+\//, "")
    .replace(/[-_.]+/g, " ")
    .trim();
  return words.length > 0
    ? words.charAt(0).toUpperCase() + words.slice(1)
    : name;
}

export const parseJson = (text: string | undefined): unknown => {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
};

/** Whether a file's name says it holds a secret, and it is not source code. */
export const looksSecret = (path: string) => {
  const name = basename(path);
  return SECRET_NAME.test(name) && !SOURCE_EXTENSION.test(name);
};

/** Why a file would likely be left out of the app, or undefined when there is no reason to. */
export function suggestedReason(path: string): SuggestedReason | undefined {
  if (FOREIGN_LOCKFILES.has(basename(path))) return "lockfile";
  if (looksSecret(path)) return "secret";
  return undefined;
}

// A file's text, or undefined when it is not UTF-8.
async function decodeText(file: RepositoryFile): Promise<string | undefined> {
  const bytes = await file.bytes();
  try {
    return utf8.decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

// The files by path, with each read once as text or bytes.
export class Files {
  readonly byPath = new Map<string, RepositoryFile>();
  private readonly texts = new Map<string, Promise<string | undefined>>();
  constructor(files: readonly RepositoryFile[] = []) {
    for (const file of files) this.byPath.set(file.path, file);
  }
  has(path: string) {
    return this.byPath.has(path);
  }
  paths() {
    return [...this.byPath.keys()].sort();
  }
  // The file's text, or undefined when there is no such file or it is not UTF-8.
  text(path: string): Promise<string | undefined> {
    const file = this.byPath.get(path);
    if (!file) return Promise.resolve(undefined);
    let text = this.texts.get(path);
    if (!text) {
      text = decodeText(file);
      this.texts.set(path, text);
    }
    return text;
  }
}

// Which paths the directory's own .gitignore files leave out, as git would: each file's rules
// apply beneath its directory, to the path and to every directory on the way to it.
export async function gitignored(
  files: Files,
): Promise<(path: string) => boolean> {
  const rules: { base: string; rules: Ignore }[] = [];
  for (const path of files.paths()) {
    if (basename(path) !== ".gitignore") continue;
    const text = await files.text(path);
    if (text === undefined) continue;
    const base = path.slice(0, -".gitignore".length).replace(/\/$/, "");
    rules.push({ base, rules: ignore().add(text) });
  }
  return (path: string) => {
    for (const { base, rules: scoped } of rules) {
      if (!under(base, path)) continue;
      const relativeParts = within(base, path).split("/");
      for (let depth = 1; depth <= relativeParts.length; depth++) {
        const candidate = relativeParts.slice(0, depth).join("/");
        const isDirectory = depth < relativeParts.length;
        if (scoped.ignores(isDirectory ? candidate + "/" : candidate))
          return true;
      }
    }
    return false;
  };
}

export const excludedPath = (path: string) =>
  path.split("/").some((segment) => EXCLUDED_DIRECTORIES.has(segment)) ||
  excludedFile(basename(path));

/** The report as lines a person or an agent reads. */
export function describeRepositoryImport(
  report: RepositoryImportReport,
): string {
  const number = (value: number) => value.toLocaleString("en-US");
  const lines = [`Title: ${report.title}`];
  for (const kind of REPOSITORY_DOCUMENT_KINDS) {
    if (kind === "app" && report.app)
      lines.push(
        `${kind}: ${report.app.files} files, ${number(report.app.bytes)} bytes, from ${report.app.root}`,
      );
    else lines.push(`${kind}: ${report.found[kind] ?? "missing"}`);
  }
  const why: Record<SuggestedReason, string> = {
    secret: "looks like a secret",
    lockfile: "a lockfile the sandbox does not use",
  };
  for (const { path, reason } of report.suggested)
    lines.push(`consider leaving out ${path}: ${why[reason]}`);
  for (const warning of report.warnings) lines.push(`warning: ${warning}`);
  return lines.join("\n");
}
