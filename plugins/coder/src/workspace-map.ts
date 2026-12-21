import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { defineWorkspaceInputs } from "@corbits-builder/plugin";
import {
  BOOKKEEPING_DIRECTORIES,
  DOCUMENTS_DIRECTORY,
  EXCLUDED_DIRECTORIES,
  excludedFile,
} from "@corbits-builder/schemas/app-files";
import {
  customProperties,
  onOneLine,
} from "@corbits-builder/schemas/stylesheet";
import { type } from "arktype";

export const MAX_FILE_BYTES = 256 * 1024;

const MAX_DIRS = 500;
const MAX_FILES = 200;
const MAX_ENTRIES = 2000;
const MAX_PACKAGES = 8;
const MAX_CSS_FILES = 6;
const MAP = "workspace-map.md";
const DESIGN_STYLES = ".builder/tokens.css";
const SCHEMES = [":root", ".dark"];
const GUIDES = ["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "README.md"];
// Builder marks its working folders only in a folder of the person's, so the mark tells the coder
// it works there.
const WORKING_FOLDER_MARK = join(".inputs", ".gitignore");

const GIT_SECTION = [
  "## Git",
  "",
  "This folder is a git repository. Read its history, status and diffs as you need, but commits, branches and staging are the person's, and they may edit files while you work. Never change `.git`. If an install fails while writing under `.git`, as a hooks installer such as husky does, run it again with that step turned off (for husky, `HUSKY=0`); never work around the refusal.",
];
const BUILDERS_FOLDERS_SECTION = [
  "## Builder's folders",
  "",
  `${BOOKKEEPING_DIRECTORIES.map((name) => `\`${name}\``).join(", ")} are Builder's. Each one is ignored by git, so search them with \`rg --no-ignore\`. \`${DOCUMENTS_DIRECTORY}\` holds the project's documents, which Builder writes and git tracks; it cannot be changed.`,
];
const NOT_LISTED: ReadonlySet<string> = new Set([
  ...EXCLUDED_DIRECTORIES,
  ...BOOKKEEPING_DIRECTORIES,
  DOCUMENTS_DIRECTORY,
]);
const NATIVE_TOOLS_SECTION = [
  "## Native tools",
  "",
  "If Xcode, Swift packages or simulators fail, run `xcrun simctl list devices`. If that fails with 'CoreSimulatorService connection became invalid', this project is sandboxed. Stop and say so in your report: the person can delete this project (the folder stays; this conversation and its saved versions do not) and make it again unsandboxed.",
];

const StringRecord = type({ "[string]": "string" });
const PackageManifest = type({
  "scripts?": StringRecord,
  "dependencies?": StringRecord,
  "devDependencies?": StringRecord,
});
const PackageManifestJson = type("string.json.parse").to(PackageManifest);

type FileList = { files: string[]; truncated: boolean };
type PackageInfo = {
  path: string;
  scripts: [string, string][];
  dependencies: string[];
  devDependencies: string[];
};
type TokenSource = {
  path: string;
  schemes: ReadonlyMap<string, ReadonlyMap<string, string>>;
};
type Setting = { guides: string[]; git: boolean; personsFolder: boolean };

// Keeps untrusted names and commands on one line without altering single-line whitespace.
function singleLine(text: string): string {
  if (/[\r\n]/.test(text)) return JSON.stringify(text);
  return text;
}

function designTokens(css: string) {
  const tokens = new Map<string, ReadonlyMap<string, string>>();
  for (const scheme of SCHEMES) {
    const properties = customProperties(css, scheme);
    if (properties !== undefined && properties.size > 0)
      tokens.set(scheme, properties);
  }
  return tokens;
}

function sortedKeys(record: Record<string, string> | undefined): string[] {
  if (record === undefined) return [];
  return Object.keys(record).sort().map(singleLine);
}

function parsePackageInfo(path: string, raw: string): PackageInfo | undefined {
  const manifest = PackageManifestJson(raw);
  if (manifest instanceof type.errors) return undefined;
  const scripts: [string, string][] = [];
  if (manifest.scripts !== undefined) {
    for (const [name, cmd] of Object.entries(manifest.scripts))
      scripts.push([singleLine(name), singleLine(cmd)]);
  }
  const dependencies = sortedKeys(manifest.dependencies);
  const devDependencies = sortedKeys(manifest.devDependencies);
  if (scripts.length + dependencies.length + devDependencies.length === 0)
    return undefined;
  return { path, scripts, dependencies, devDependencies };
}

// Opens a regular file inside the workspace without following symlinks or blocking on pipes,
// while enforcing a byte cap on the open descriptor.
async function readInside(
  workspace: string,
  workspaceReal: string,
  relPath: string,
): Promise<string | undefined> {
  const target = join(workspace, relPath);
  const expectedDir = dirname(join(workspaceReal, relPath));
  let file;
  try {
    file = await open(
      target,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const opened = await file.stat();
    if (!opened.isFile() || opened.size > MAX_FILE_BYTES) return undefined;
    if ((await realpath(dirname(target))) !== expectedDir) return undefined;
    const named = await lstat(target);
    if (named.dev !== opened.dev || named.ino !== opened.ino) return undefined;
    const buf = Buffer.alloc(MAX_FILE_BYTES + 1);
    let total = 0;
    for (;;) {
      const { bytesRead } = await file.read(
        buf,
        total,
        buf.length - total,
        total,
      );
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > MAX_FILE_BYTES) return undefined;
    }
    return buf.subarray(0, total).toString("utf8");
  } catch {
    return undefined;
  } finally {
    await file?.close();
  }
}

// Breadth-first bounded walk so sibling top-level folders stay visible when truncated.
async function listWorkspaceFiles(workspaceReal: string): Promise<FileList> {
  const files: string[] = [];
  let truncated = false;
  let visitedDirs = 0;
  let visitedEntries = 0;
  const queue = [""];
  let head = 0;
  while (head < queue.length && !truncated) {
    if (visitedDirs >= MAX_DIRS) {
      truncated = true;
      break;
    }
    const relDir = queue[head];
    head += 1;
    if (relDir === undefined) continue;
    visitedDirs += 1;
    const dir = join(workspaceReal, relDir);
    const dirs: string[] = [];
    const found: string[] = [];
    try {
      if (relDir !== "") {
        const info = await lstat(dir);
        if (info.isSymbolicLink() || !info.isDirectory()) continue;
        if ((await realpath(dir)) !== dir) continue;
      }
      const handle = await opendir(dir);
      for await (const entry of handle) {
        visitedEntries += 1;
        if (visitedEntries > MAX_ENTRIES) {
          truncated = true;
          break;
        }
        if (entry.isSymbolicLink()) continue;
        let relPath = entry.name;
        if (relDir !== "") relPath = `${relDir}/${entry.name}`;
        if (entry.isDirectory() && !NOT_LISTED.has(entry.name))
          dirs.push(relPath);
        else if (entry.isFile() && !excludedFile(entry.name))
          found.push(relPath);
      }
    } catch {
      continue;
    }
    for (const relPath of found.sort()) {
      if (files.length >= MAX_FILES) {
        truncated = true;
        break;
      }
      files.push(relPath);
    }
    queue.push(...dirs.sort());
  }
  return { files: files.sort(), truncated };
}

async function present(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function settingOf(
  workspaceReal: string,
  list: FileList,
): Promise<Setting> {
  const [git, personsFolder] = await Promise.all([
    present(join(workspaceReal, ".git")),
    present(join(workspaceReal, WORKING_FOLDER_MARK)),
  ]);
  const guides = GUIDES.filter((name) => list.files.includes(name));
  return { guides, git, personsFolder };
}

function settingSections(setting: Setting): string[][] {
  const sections: string[][] = [];
  if (setting.guides.length > 0)
    sections.push([
      "## Read first",
      "",
      "The guides to this code. Read them before you change it.",
      ...setting.guides.map((name) => `- ${name}`),
    ]);
  if (setting.git) sections.push(GIT_SECTION);
  if (setting.personsFolder)
    sections.push(BUILDERS_FOLDERS_SECTION, NATIVE_TOOLS_SECTION);
  return sections;
}

function formatWorkspaceMap(
  list: FileList,
  sections: readonly string[][],
  packages: readonly PackageInfo[],
  tokenSources: readonly TokenSource[],
): string {
  const lines = [
    "# Workspace map when this work started",
    "",
    "Paths are relative to the workspace root.",
  ];
  for (const section of sections) lines.push("", ...section);
  if (list.files.length > 0 || list.truncated) {
    lines.push("", "## Files", ...list.files.map(singleLine));
    if (list.truncated) lines.push("... (truncated)");
  }
  if (packages.length > 0) {
    lines.push("", "## Packages");
    for (const pkg of packages) {
      lines.push("", `### ${singleLine(pkg.path)}`);
      if (pkg.scripts.length > 0)
        lines.push("Scripts:", ...pkg.scripts.map(([k, v]) => `- ${k}: ${v}`));
      if (pkg.dependencies.length > 0)
        lines.push(`Dependencies: ${pkg.dependencies.join(", ")}`);
      if (pkg.devDependencies.length > 0)
        lines.push(`Dev dependencies: ${pkg.devDependencies.join(", ")}`);
    }
  }
  for (const { path, schemes } of tokenSources) {
    for (const [scheme, props] of schemes) {
      lines.push(
        "",
        `## Tokens in ${scheme} (${singleLine(path)})`,
        "```css",
        ...[...props].map(([name, val]) => `--${name}: ${onOneLine(val)};`),
        "```",
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

function shallowFirst(a: string, b: string): number {
  const depthDiff = a.split("/").length - b.split("/").length;
  if (depthDiff !== 0) return depthDiff;
  return a.localeCompare(b);
}

export default defineWorkspaceInputs(
  async (workspace): Promise<Record<string, string>> => {
    let workspaceReal: string;
    try {
      workspaceReal = await realpath(workspace);
    } catch {
      return {};
    }
    const list = await listWorkspaceFiles(workspaceReal);
    const packagePaths = list.files
      .filter(
        (path) => path === "package.json" || path.endsWith("/package.json"),
      )
      .sort(shallowFirst)
      .slice(0, MAX_PACKAGES);
    const cssPaths = [
      DESIGN_STYLES,
      ...list.files
        .filter((path) => path.endsWith(".css"))
        .sort(shallowFirst)
        .slice(0, MAX_CSS_FILES),
    ];
    const [rawPackages, rawTokenSources] = await Promise.all([
      Promise.all(
        packagePaths.map(async (path) => {
          const text = await readInside(workspace, workspaceReal, path);
          if (text === undefined) return undefined;
          return parsePackageInfo(path, text);
        }),
      ),
      Promise.all(
        cssPaths.map(async (path) => {
          const css = await readInside(workspace, workspaceReal, path);
          if (css === undefined) return undefined;
          const schemes = designTokens(css);
          if (schemes.size === 0) return undefined;
          return { path, schemes };
        }),
      ),
    ]);
    const packages = rawPackages.filter((pkg) => pkg !== undefined);
    const tokenSources = rawTokenSources.filter((src) => src !== undefined);
    const sections = settingSections(await settingOf(workspaceReal, list));
    if (
      !list.truncated &&
      list.files.length +
        sections.length +
        packages.length +
        tokenSources.length ===
        0
    )
      return {};
    return {
      [MAP]: formatWorkspaceMap(list, sections, packages, tokenSources),
    };
  },
);
