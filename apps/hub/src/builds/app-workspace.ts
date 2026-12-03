import { readdir } from "node:fs/promises";
import { holdsApp } from "@corbits-builder/schemas/app-files";
import { INPUTS_DIRECTORY } from "../config/inputs.ts";

// Exclude hub-managed directories because the hub unpacks them before seeding the app.
export const HUB_DIRECTORIES = new Set([".builder", INPUTS_DIRECTORY]);

export const linkOrGone = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  (error.code === "ELOOP" || error.code === "ENOENT");

// Return false when the workspace directory does not exist yet or cannot be followed.
export async function workspaceHoldsApp(workspace: string) {
  try {
    const entries = await readdir(workspace);
    return holdsApp(entries.filter((entry) => !HUB_DIRECTORIES.has(entry)));
  } catch (error) {
    if (linkOrGone(error)) return false;
    throw error;
  }
}
