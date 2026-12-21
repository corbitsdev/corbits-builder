import { constants, realpathSync, statSync } from "node:fs";
import { lstat, open, readdir, realpath, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import {
  BOOKKEEPING_DIRECTORIES,
  BOOKKEEPING_MARK,
  type AppFolderAdmissionRefusal,
} from "@corbits-builder/schemas/app-files";
import { isSingleUserMode } from "../auth/local-session.ts";
import { Refused } from "../auth/router.ts";
import { ISOLATION_MODE } from "../db/environment.ts";
import type { ProjectRecord } from "../db/store.ts";

/** The project's folder on the host, which holds only its agents' workspaces. */
export const projectRoot = (dataDirectory: string, id: string) =>
  join(dataDirectory, "projects", id);

/** The app folder Builder makes and owns inside a project's folder. */
export const managedAppFolder = (root: string) => join(root, "app");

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

// Where a folder sits: its own device and inode, then each folder above it to the root. Paths can
// name one folder twice, since a Mac's volumes ignore case and firmlinks give a folder two real
// paths, but the device and inode cannot.
async function placeOf(path: string): Promise<string[] | undefined> {
  const place: string[] = [];
  for (let current = path; ; current = dirname(current)) {
    try {
      const { dev, ino } = await stat(current);
      place.push(`${String(dev)}:${String(ino)}`);
    } catch {
      return undefined;
    }
    if (dirname(current) === current) return place;
  }
}

const holdsPath = (outer: string, inner: string) =>
  inner === outer ||
  inner.startsWith(outer.endsWith("/") ? outer : `${outer}/`);

// Whether one folder is the other or holds it, by place where both can be read, else by path.
async function overlaps(
  folder: { path: string; place: readonly string[] },
  other: string,
): Promise<boolean> {
  const place = await placeOf(other);
  if (place === undefined)
    return holdsPath(folder.path, other) || holdsPath(other, folder.path);
  return (
    place.includes(folder.place[0] ?? "") ||
    folder.place.includes(place[0] ?? "")
  );
}

/**
 * Whether a new project may work in the folder at `path`, which the person chose: its real path when
 * it may, or why not. A folder Builder worked in before is taken again, its working folders emptied
 * of what an earlier project left there, which is the only thing admission ever changes.
 */
export async function admitAppFolder(
  path: string,
  records: readonly Pick<ProjectRecord, "appFolder">[],
  dataDirectory: string,
): Promise<{ path: string } | { refused: AppFolderAdmissionRefusal }> {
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
  const home = homedir();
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
  const marked: string[] = [];
  for (const name of BOOKKEEPING_DIRECTORIES) {
    const working = join(real, name);
    try {
      await lstat(working);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") continue;
      return { refused: "not_builders" };
    }
    if (!(await isBuildersFolder(working))) return { refused: "not_builders" };
    marked.push(working);
  }
  for (const working of marked)
    for (const entry of await readdir(working))
      if (entry !== ".gitignore")
        await rm(join(working, entry), { recursive: true, force: true });
  return { path: real };
}
