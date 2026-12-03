import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { hasCode } from "@intx/types";
import { HUB_DIRECTORIES } from "./app-workspace.ts";

const KEPT_WORKSPACES = "project-workspaces";

/**
 * Where the sidecar keeps a project's app workspace between Coder runs. It sits under the same
 * data directory as each run's own workspace, so moving between the two is a rename. A project id
 * is unique across tenants, so the hub finds it from the id alone.
 */
export function keptWorkspacePath(dataDir: string, projectId: string) {
  return join(dataDir, KEPT_WORKSPACES, encodeURIComponent(projectId));
}

/**
 * Moves the project's kept workspace, if any, into a run's workspace that holds no app yet. The
 * run's repository then makes it a checkout of the saved app's main, so files a run left unsaved,
 * or a move cut short, are reset while its installed packages stay.
 */
export async function claimKeptWorkspace(kept: string, workspace: string) {
  let entries: string[];
  try {
    entries = await readdir(kept);
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return;
    throw error;
  }
  await moveEntries(kept, workspace, entries);
  await rm(kept, { recursive: true, force: true });
}

/**
 * Moves a finished run's workspace to where the project's next Coder run claims it, in place of
 * what was kept before. The design and inputs are left behind: each run writes them afresh.
 * The entries are gathered beside the kept workspace and swapped in by rename, so a run stopped
 * part way leaves the previous kept workspace whole.
 */
export async function keepWorkspace(workspace: string, kept: string) {
  const suffix = crypto.randomUUID();
  const staged = `${kept}.next-${suffix}`;
  const previous = `${kept}.old-${suffix}`;
  let movedPrevious = false;
  let swapped = false;
  try {
    await mkdir(staged, { recursive: true });
    await moveEntries(workspace, staged, await readdir(workspace));
    movedPrevious = await moveAside(kept, previous);
    try {
      await rename(staged, kept);
      swapped = true;
    } catch (error) {
      if (movedPrevious) {
        try {
          await rename(previous, kept);
        } catch {
          // Keep previous intact if restoration fails; rethrow the swap error.
        }
      }
      throw error;
    }
  } finally {
    await rm(staged, { recursive: true, force: true });
    if (swapped && movedPrevious) {
      await rm(previous, { recursive: true, force: true });
    }
  }
}

async function moveAside(from: string, to: string) {
  try {
    await rename(from, to);
    return true;
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return false;
    throw error;
  }
}

// Entries are moved one at a time so the run's workspace directory, which the sandbox and the hub
// address by path, is never replaced.
async function moveEntries(from: string, to: string, entries: string[]) {
  for (const entry of entries) {
    if (HUB_DIRECTORIES.has(entry)) continue;
    await rm(join(to, entry), { recursive: true, force: true });
    await rename(join(from, entry), join(to, entry));
  }
}
