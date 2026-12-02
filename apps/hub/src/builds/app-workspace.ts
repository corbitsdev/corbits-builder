import { readdir, stat } from "node:fs/promises";
import { hasCode } from "@intx/types/has-code";
import { holdsApp } from "@corbits-builder/schemas/app-files";
import { INPUTS_DIRECTORY } from "../config/inputs.ts";

const MISSING = new Set(["ENOENT", "ENOTDIR"]);
// The hub unpacks the design and the run's inputs into the workspace before the app is seeded, so
// they are not the app.
const HUB_DIRECTORIES = new Set([".builder", INPUTS_DIRECTORY]);

// A path under a file names nothing, as a path whose last part is missing does.
export async function pathExists(path: string) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (hasCode(error) && MISSING.has(error.code)) return false;
    throw error;
  }
}

export async function directoryExists(path: string) {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (hasCode(error) && MISSING.has(error.code)) return false;
    throw error;
  }
}

export const linkOrGone = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  (error.code === "ELOOP" || error.code === "ENOENT");

/** Whether a workspace holds an app yet; one not made yet holds none. */
export async function workspaceHoldsApp(workspace: string) {
  try {
    const entries = await readdir(workspace);
    return holdsApp(entries.filter((entry) => !HUB_DIRECTORIES.has(entry)));
  } catch (error) {
    if (linkOrGone(error)) return false;
    throw error;
  }
}
