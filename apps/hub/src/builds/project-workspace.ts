import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { hasCode } from "@intx/types";
import { HUB_DIRECTORIES } from "./app-workspace.ts";

const KEPT_WORKSPACES = "project-workspaces";

// Keep workspaces under the sidecar data directory so moving between runs is an atomic rename.
export function keptWorkspacePath(dataDir: string, projectId: string) {
  return join(dataDir, KEPT_WORKSPACES, encodeURIComponent(projectId));
}

// Claim the kept workspace into an empty run directory so installed packages stay while git resets unsaved files.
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

// Stage entries beside the target and swap by rename so an interrupted run preserves the previous kept workspace.
export async function keepWorkspace(workspace: string, kept: string) {
  const suffix = crypto.randomUUID();
  const staged = `${kept}.next-${suffix}`;
  const previous = `${kept}.old-${suffix}`;
  let movedPrevious = false;
  let swapped = false;
  try {
    await mkdir(staged, { recursive: true });
    const entries = await readdir(workspace);
    await moveEntries(workspace, staged, entries);
    movedPrevious = await moveAside(kept, previous);
    try {
      await rename(staged, kept);
      swapped = true;
    } catch (error) {
      if (movedPrevious) {
        try {
          await rename(previous, kept);
        } catch {
          // Leave the previous workspace on disk if restoration fails and rethrow the swap error.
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

// Move entries one by one so the run directory path remains stable for the sandbox and hub.
async function moveEntries(from: string, to: string, entries: string[]) {
  for (const entry of entries) {
    if (HUB_DIRECTORIES.has(entry)) continue;
    await rm(join(to, entry), { recursive: true, force: true });
    await rename(join(from, entry), join(to, entry));
  }
}
