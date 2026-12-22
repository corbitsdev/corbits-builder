import { join } from "node:path";
import type { ProjectRecord } from "../db/store.ts";

/** The project's folder on the host, which holds only its agents' workspaces. */
export const projectRoot = (dataDirectory: string, id: string) =>
  join(dataDirectory, "projects", id);

/** The app folder Builder makes and owns inside a project's folder. */
export const managedAppFolder = (root: string) => join(root, "app");

/** Whether a path has a .git in it at any depth, by which a file could plant repository settings. */
export const namesGit = (path: string): boolean =>
  path.split("/").some((segment) => segment.toLowerCase() === ".git");

/** The folder that holds a project's code, for code that has no open session. */
export function appFolderOf(
  dataDirectory: string,
  record: Pick<ProjectRecord, "projectId">,
): string {
  return managedAppFolder(projectRoot(dataDirectory, record.projectId));
}
