import {
  constants,
  existsSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  statSync,
} from "node:fs";
import {
  access,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rm,
  rmdir,
  stat,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { AppFolderReading } from "@corbits-builder/isolation/preview-runner";
import { isErrnoCode } from "@corbits-builder/isolation/safe-files";
import {
  BOOKKEEPING_DIRECTORIES,
  BOOKKEEPING_MARK,
  DOCUMENTS_DIRECTORY,
  PROJECT_FILE,
  PROTECTED_PATHS,
  holdsApp,
  type AppFolderAdmissionRefusal,
} from "@corbits-builder/schemas/app-files";
import {
  MAX_PROJECT_FILE_BYTES,
  ProjectExport,
  type AppFolderHolder,
  type AppFolderInspection,
  type AppFolderIsolation,
} from "@corbits-builder/schemas/project";
import { type } from "arktype";
import { isSingleUserMode } from "../auth/local-session.ts";
import { refuse, Refused } from "../auth/router.ts";
import { homeDirectory, ISOLATION_MODE } from "../db/environment.ts";
import type { ProjectRecord } from "../db/store.ts";

/** The project's folder on the host, which holds only its agents' workspaces. */
export const projectRoot = (dataDirectory: string, id: string) =>
  join(dataDirectory, "projects", id);

/** The app folder Builder makes and owns inside a project's folder. */
export const managedAppFolder = (root: string) => join(root, "app");

const holdsPath = (outer: string, inner: string) =>
  inner === outer ||
  inner.startsWith(outer.endsWith("/") ? outer : `${outer}/`);

const orUndefined = <T>(read: () => T): T | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

/** A path for showing, with the home folder written as ~. */
export function shortPath(path: string): string {
  const home = homeDirectory();
  return holdsPath(home, path) ? `~${path.slice(home.length)}` : path;
}

// Where a folder's repository is kept when that is not its .git: what .git links to, the directory a
// .git file names, and the one a linked worktree shares with its repository. Each is given as it is
// named and by its real path, and need not exist yet, since git would use one made there later.
function gitDirectoriesOf(folder: string): string[] {
  const entry = join(folder, ".git");
  const named: string[] = [];
  const name = (from: string, path: string) => {
    const directory = resolve(from, path);
    named.push(
      directory,
      orUndefined(() => realpathSync(directory)) ?? directory,
    );
    return directory;
  };
  const link = orUndefined(() => readlinkSync(entry));
  if (link !== undefined) name(folder, link);
  let directory = entry;
  if (orUndefined(() => statSync(entry).isFile())) {
    const text = orUndefined(() => readFileSync(entry, "utf8")) ?? "";
    const target = /^gitdir: (.+)/.exec(text)?.[1];
    if (target === undefined) return named;
    directory = name(folder, target);
  }
  const common = orUndefined(() =>
    readFileSync(join(directory, "commondir"), "utf8").trim(),
  );
  if (common) name(directory, common);
  return named;
}

/**
 * What every sandboxed command may read but not change in a folder of the person's, as the folder is
 * now: the protected paths, and wherever in it its repository is kept.
 */
export const protectedIn = (folder: string): string[] => [
  ...new Set([
    ...PROTECTED_PATHS.map((name) => join(folder, name)),
    ...gitDirectoriesOf(folder).filter(
      (path) => path !== folder && holdsPath(folder, path),
    ),
  ]),
];

/** Whether a path has a .git in it at any depth, by which a file could plant repository settings. */
export const namesGit = (path: string): boolean =>
  path.split("/").some((segment) => segment.toLowerCase() === ".git");

/**
 * Whether this server lets a project work in a folder on its machine. Only Seatbelt keeps `.git`
 * read-only inside a workspace, and `ISOLATION_MODE` also says "seatbelt" on Linux, where it means
 * bubblewrap. Only one person's server may hand its agents that person's folders.
 */
export function acceptsAppFolder(
  server: { platform: string; isolation: string; singleUser: boolean } = {
    platform: process.platform,
    isolation: ISOLATION_MODE,
    singleUser: isSingleUserMode(),
  },
): boolean {
  return (
    server.platform === "darwin" &&
    server.isolation === "seatbelt" &&
    server.singleUser
  );
}

/** How a project's coder runs its commands: sandboxed unless the person chose otherwise for it. */
export const isolationOf = ({ appFolder }: Pick<ProjectRecord, "appFolder">) =>
  appFolder?.isolation ?? "sandbox";

/** How a project's app folder is read: one of the person's by its .gitignore files. */
export const appFolderReading = ({
  appFolder,
}: {
  appFolder?: object;
}): AppFolderReading => ({ gitignore: appFolder !== undefined });

// A folder renamed or replaced by a link since it was chosen is no longer the one the person chose.
function isChosenFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory() && realpathSync(path) === path;
  } catch {
    return false;
  }
}

/**
 * The folder that holds a project's code. A project that works in a folder of the person's gets it
 * only while this server accepts such folders and the folder is still there; otherwise this throws
 * `app_folder_unavailable`. It never makes the folder.
 */
export function appFolderOf(
  dataDirectory: string,
  record: Pick<ProjectRecord, "projectId" | "appFolder">,
): string {
  if (record.appFolder === undefined)
    return managedAppFolder(projectRoot(dataDirectory, record.projectId));
  const { path } = record.appFolder;
  if (acceptsAppFolder() && isChosenFolder(path)) return path;
  throw new Refused(
    409,
    "app_folder_unavailable",
    `Can't find this project's folder at ${path}.`,
  );
}

/** The app folder for code that reads it, which treats a folder that is gone as empty. */
export function appFolderIfAvailable(
  dataDirectory: string,
  record: Pick<ProjectRecord, "projectId" | "appFolder">,
): string | undefined {
  try {
    return appFolderOf(dataDirectory, record);
  } catch (cause) {
    if (cause instanceof Refused && cause.code === "app_folder_unavailable")
      return undefined;
    throw cause;
  }
}

/**
 * Whether `path` is one of Builder's own working folders: a real directory whose .gitignore is
 * exactly Builder's mark. A link, or a folder the person ignores in their own way, is not.
 */
export async function isBuildersFolder(path: string): Promise<boolean> {
  try {
    if (!(await lstat(path)).isDirectory()) return false;
    const handle = await open(
      join(path, ".gitignore"),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      return (
        (await handle.stat()).isFile() &&
        (await handle.readFile("utf8")) === BOOKKEEPING_MARK
      );
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

const ProjectFile = type("string.json.parse").to(ProjectExport);

// In a folder project the person's attached files are kept apart from the documents, so git tracks
// the documents alone.
export const ATTACHMENTS_DIRECTORY = "attachments";
/** Where the project file is written before it takes its name, so it is never there half written. */
export const STAGED_PROJECT_FILE = `${PROJECT_FILE}.tmp`;

// What stays in builder-documents when git switches to a branch without the documents or a write is
// cut short.
async function isLeftover(documents: string, name: string): Promise<boolean> {
  return (
    name === ".DS_Store" ||
    name === STAGED_PROJECT_FILE ||
    (name === ATTACHMENTS_DIRECTORY &&
      (await isBuildersFolder(join(documents, name))))
  );
}

/**
 * The builder-documents in a folder, with the project file it holds: none when it is missing or
 * holds only what Builder or Finder left there. Undefined when it is not Builder's, which only its
 * project file shows, as a clone of the folder carries no mark. Nothing is read through a link.
 */
export async function documentsIn(
  folder: string,
): Promise<{ project?: ProjectExport } | undefined> {
  const documents = join(folder, DOCUMENTS_DIRECTORY);
  try {
    if (!(await lstat(documents)).isDirectory()) return undefined;
  } catch (cause) {
    return isErrnoCode(cause, "ENOENT") ? {} : undefined;
  }
  try {
    const names = await readdir(documents);
    const leftovers = await Promise.all(
      names.map((name) => isLeftover(documents, name)),
    );
    if (leftovers.every(Boolean)) return {};
    const handle = await open(
      join(documents, PROJECT_FILE),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > MAX_PROJECT_FILE_BYTES)
        return undefined;
      const project = ProjectFile(await handle.readFile("utf8"));
      return project instanceof type.errors ? undefined : { project };
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

const BOOKKEEPING: ReadonlySet<string> = new Set(BOOKKEEPING_DIRECTORIES);

/**
 * Whether a folder holds anything besides its repository, Builder's marked working folders and
 * documents, and what `holdsApp` counts as no app. It is read raw rather than through appFiles, so one
 * holding only files the app listing leaves out, such as a .env, is never written over by a starter.
 */
export async function holdsPersonsFiles(folder: string): Promise<boolean> {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT")) return false;
    throw cause;
  }
  for (const entry of entries) {
    if (entry.name === ".git" || !holdsApp([entry.name])) continue;
    if (
      BOOKKEEPING.has(entry.name) &&
      (await isBuildersFolder(join(folder, entry.name)))
    )
      continue;
    if (
      entry.name === DOCUMENTS_DIRECTORY &&
      (await documentsIn(folder)) !== undefined
    )
      continue;
    return true;
  }
  return false;
}

// Where a folder sits: its own device and inode, then each folder above it to the root. Paths can
// name one folder twice, since a Mac's volumes ignore case and firmlinks give a folder two real
// paths, but the device and inode cannot. Links are resolved first, as the folders above a link are
// not the ones above what it names.
async function placeOf(path: string): Promise<string[] | undefined> {
  const place: string[] = [];
  try {
    for (let current = await realpath(path); ; current = dirname(current)) {
      const { dev, ino } = await stat(current);
      place.push(`${String(dev)}:${String(ino)}`);
      if (dirname(current) === current) return place;
    }
  } catch {
    return undefined;
  }
}

type Folder = { path: string; place: readonly string[] };

// Whether a folder is another or holds it, and whether it is the other or sits inside it: by place
// where both can be read, else by path.
async function against(folder: Folder, other: string) {
  const place = await placeOf(other);
  return place === undefined
    ? {
        holds: holdsPath(folder.path, other),
        inside: holdsPath(other, folder.path),
      }
    : {
        holds: place.includes(folder.place[0] ?? ""),
        inside: folder.place.includes(place[0] ?? ""),
      };
}

async function isWritable(folder: string): Promise<boolean> {
  try {
    await access(folder, constants.W_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function overlaps(folder: Folder, other: string): Promise<boolean> {
  const { holds, inside } = await against(folder, other);
  return holds || inside;
}

type FolderRefusal = {
  refused: AppFolderAdmissionRefusal;
  /** The folder in it that is not Builder's, when that is why. */
  found?: string;
};
type Admission =
  | {
      path: string;
      /** The project file its builder-documents holds, when it holds one. */
      project?: ProjectExport;
    }
  | FolderRefusal;

/** The server's answer to a project that asked for a folder it cannot have. */
export const refuseFolder = ({ refused, found }: FolderRefusal) =>
  refuse(
    409,
    refused,
    "This folder can't be used for a project.",
    found === undefined ? {} : { found },
  );

/**
 * Whether a new project may work in the folder at `path`, which the person chose: its real path when
 * it may, or why not. Changes nothing.
 */
export async function checkAppFolder(
  path: string,
  records: readonly Pick<ProjectRecord, "appFolder">[],
  dataDirectory: string,
): Promise<Admission> {
  if (!acceptsAppFolder()) return { refused: "unsupported_server" };
  let real: string;
  try {
    if (!isAbsolute(path)) return { refused: "missing" };
    if (!(await stat(path)).isDirectory()) return { refused: "not_directory" };
    real = await realpath(path);
  } catch {
    return { refused: "missing" };
  }
  const place = await placeOf(real);
  if (place === undefined) return { refused: "missing" };
  const folder = { path: real, place };
  const home = homeDirectory();
  const homePlace = await placeOf(home);
  if (
    homePlace === undefined
      ? holdsPath(real, home)
      : homePlace.includes(place[0] ?? "")
  )
    return { refused: "home_or_ancestor" };
  if (await overlaps(folder, dataDirectory))
    return { refused: "overlaps_data" };
  for (const record of records)
    if (record.appFolder && (await overlaps(folder, record.appFolder.path)))
      return { refused: "overlaps_project" };
  if (!(await isWritable(real))) return { refused: "not_writable" };
  for (const name of BOOKKEEPING_DIRECTORIES) {
    const working = join(real, name);
    try {
      await lstat(working);
    } catch (cause) {
      if (isErrnoCode(cause, "ENOENT")) continue;
      return { refused: "not_builders", found: name };
    }
    if (!(await isBuildersFolder(working)))
      return { refused: "not_builders", found: name };
  }
  const documents = await documentsIn(real);
  if (documents === undefined)
    return { refused: "not_builders", found: DOCUMENTS_DIRECTORY };
  return { path: real, ...documents };
}

/**
 * Takes the folder at `path` for a new project when it passes every check. A folder Builder worked
 * in before is taken again, its working folders emptied of what an earlier project left there, which
 * is the only thing admission ever changes.
 */
export async function admitAppFolder(
  path: string,
  records: readonly Pick<ProjectRecord, "appFolder">[],
  dataDirectory: string,
): Promise<Admission> {
  const checked = await checkAppFolder(path, records, dataDirectory);
  if ("refused" in checked) return checked;
  for (const name of BOOKKEEPING_DIRECTORIES) {
    const working = join(checked.path, name);
    if (!(await isBuildersFolder(working))) continue;
    for (const entry of await readdir(working))
      if (entry !== ".gitignore")
        await rm(join(working, entry), { recursive: true, force: true });
  }
  return checked;
}

// A projects folder not made yet is judged by where it would be, and has no place of its own, so
// nothing is found inside it.
async function projectsFolderAt(
  root: string,
): Promise<Folder | { refused: AppFolderAdmissionRefusal }> {
  if (!isAbsolute(root)) return { refused: "missing" };
  try {
    const exists = await lstat(root).then(
      () => true,
      (cause: unknown) => {
        if (isErrnoCode(cause, "ENOENT")) return false;
        throw cause;
      },
    );
    const nearest = exists ? root : dirname(root);
    if (!(await stat(nearest)).isDirectory())
      return { refused: "not_directory" };
    const real = await realpath(nearest);
    const place = await placeOf(real);
    if (place === undefined) return { refused: "missing" };
    return exists
      ? { path: real, place }
      : { path: join(real, basename(root)), place: ["", ...place] };
  } catch {
    return { refused: "missing" };
  }
}

/**
 * Whether new projects' folders may be made in the folder at `root`, which need not exist while the
 * one above it does: its real path when they may, or why not. It has to be inside the home folder,
 * which the sandbox hides, so one project's agents never read another's folder. Changes nothing.
 */
async function checkProjectsFolder(
  root: string,
  records: readonly Pick<ProjectRecord, "appFolder">[],
  dataDirectory: string,
): Promise<Admission> {
  if (!acceptsAppFolder()) return { refused: "unsupported_server" };
  const folder = await projectsFolderAt(root);
  if ("refused" in folder) return folder;
  const home = (await placeOf(homeDirectory()))?.[0];
  if (home === undefined || !folder.place.slice(1).includes(home))
    return { refused: "outside_home" };
  if (await overlaps(folder, dataDirectory))
    return { refused: "overlaps_data" };
  for (const { appFolder } of records)
    if (appFolder && (await against(folder, appFolder.path)).inside)
      return { refused: "overlaps_project" };
  const { path } = folder;
  return (await isWritable(existsSync(path) ? path : dirname(path)))
    ? { path }
    : { refused: "not_writable" };
}

// A project's title or prompt as a folder name: letters with their combining marks, digits and "-"
// only, so it can hold no "/" or "..". A mark on anything else, such as an emoji's, goes with what it is on.
function folderName(text: string): string {
  const dashed = text
    .toLowerCase()
    .replace(/(?:^\p{M}+|[^\p{L}\p{N}\p{M}]\p{M}*)+/gu, "-");
  // Cut by code point, which "u" makes "." match.
  const cut = /^.{0,48}/u.exec(dashed)?.[0] ?? "";
  return cut.replace(/^-|-$/g, "") || "project";
}

/** Makes one folder and says whether it did; false when something of that name is there. */
async function madeFolder(path: string): Promise<boolean> {
  try {
    await mkdir(path);
    return true;
  } catch (cause) {
    if (isErrnoCode(cause, "EEXIST")) return false;
    throw cause;
  }
}

/**
 * Makes a folder in the projects folder at `root` for a new project, named after `text`, and
 * admits it. A folder or link already there is never taken over, and neither is the name of a
 * project's folder that is missing for now: the next free name is used.
 */
export async function makeAppFolder(
  root: string,
  text: string,
  records: readonly Pick<ProjectRecord, "appFolder">[],
  dataDirectory: string,
): Promise<Admission> {
  const parent = await checkProjectsFolder(root, records, dataDirectory);
  if ("refused" in parent) return parent;
  await madeFolder(parent.path);
  const name = folderName(text);
  for (let count = 1; ; count++) {
    const path = join(
      parent.path,
      count === 1 ? name : `${name}-${String(count)}`,
    );
    if (!(await madeFolder(path))) continue;
    const admitted = await admitAppFolder(path, records, dataDirectory);
    if (!("refused" in admitted) || admitted.refused !== "overlaps_project")
      return admitted;
    await rmdir(path);
  }
}

/**
 * Names the folder Builder made for a project after `title`. The folder keeps its name when it already
 * has that one, or when `inUse` says so once the new name is free. Says whether it was renamed.
 */
export async function renameAppFolder(
  appFolder: { path: string },
  title: string,
  records: readonly Pick<ProjectRecord, "appFolder">[],
  dataDirectory: string,
  inUse: () => Promise<boolean>,
): Promise<boolean> {
  if (basename(appFolder.path) === folderName(title)) return false;
  const made = await makeAppFolder(
    dirname(appFolder.path),
    title,
    records,
    dataDirectory,
  );
  if ("refused" in made) return false;
  if (await inUse()) {
    await rmdir(made.path);
    return false;
  }
  // Both at once, so nothing looks for the folder in between.
  renameSync(appFolder.path, made.path);
  appFolder.path = made.path;
  return true;
}

type HolderRecord = Pick<
  ProjectRecord,
  "appFolder" | "projectId" | "status" | "tenantId" | "title"
>;

/**
 * The tenant's project that keeps a new one out of the folder at `path`: the one that works in that
 * very folder, else the first in a folder inside or around it.
 */
async function holderOf(
  path: string,
  records: readonly HolderRecord[],
  tenantId: string,
): Promise<AppFolderHolder | undefined> {
  const place = await placeOf(path);
  if (place === undefined) return undefined;
  let nearby: AppFolderHolder | undefined;
  for (const { appFolder, projectId, status, title, ...record } of records) {
    if (appFolder === undefined || record.tenantId !== tenantId) continue;
    const { holds, inside } = await against({ path, place }, appFolder.path);
    if (!holds && !inside) continue;
    const holder = { projectId, title, archived: status === "archived" };
    if (holds && inside) return { ...holder, relation: "same" };
    nearby ??= { ...holder, relation: holds ? "inside" : "contains" };
  }
  return nearby;
}

/**
 * What creation would find in the folder at `path`, or without one in the projects folder at `root`,
 * whose path is for showing, and the mode it would start in by default. It never answers what a folder
 * holds beyond whether it holds anything of the person's, and changes nothing.
 */
export async function inspectAppFolder(
  path: string | undefined,
  { root, isolation }: { root: string; isolation: AppFolderIsolation },
  records: readonly HolderRecord[],
  tenantId: string,
  dataDirectory: string,
): Promise<AppFolderInspection> {
  if (path === undefined) {
    const checked = await checkProjectsFolder(root, records, dataDirectory);
    return {
      path: shortPath(root),
      ...("refused" in checked ? { refused: checked.refused } : {}),
      git: false,
      project: false,
      files: false,
      isolation,
    };
  }
  const checked = await checkAppFolder(path, records, dataDirectory);
  if ("refused" in checked) {
    const holder =
      checked.refused === "overlaps_project"
        ? await holderOf(await realpath(path), records, tenantId)
        : undefined;
    return {
      path,
      ...checked,
      ...(holder ? { holder } : {}),
      git: false,
      project: false,
      files: false,
      isolation,
    };
  }
  const git = await lstat(join(checked.path, ".git")).then(
    () => true,
    () => false,
  );
  return {
    path: checked.path,
    git,
    project: checked.project !== undefined,
    files: await holdsPersonsFiles(checked.path),
    isolation,
  };
}

/**
 * Makes the folder Builder has just made a git repository, with no commit. It runs before any agent
 * exists, so nothing an agent wrote is read, and inherits nothing from the server, whose GIT_DIR
 * could move the repository. A folder left without one still works.
 */
export async function initRepository(
  folder: string,
  // On a Mac without the command-line tools /usr/bin/git opens an install prompt, so they are
  // looked for first: this prints where they are.
  toolsProbe: readonly string[] = ["/usr/bin/xcode-select", "-p"],
): Promise<void> {
  const run = async (command: readonly string[]) => {
    const child = Bun.spawn([...command], {
      cwd: folder,
      env: {
        HOME: homeDirectory(),
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        LANG: "en_US.UTF-8",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const [printed, code] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    return code === 0 ? printed.trim() : undefined;
  };
  try {
    const tools = await run(toolsProbe);
    if (tools && existsSync(tools)) await run(["/usr/bin/git", "init", "-q"]);
  } catch {
    // A program that is not there cannot be started.
  }
}
