import { constants, realpathSync, statSync } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { BOOKKEEPING_MARK } from "@corbits-builder/schemas/app-files";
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
