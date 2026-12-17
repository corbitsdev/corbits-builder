import { repoPath, type Strategy } from "./select.ts";

// Adds every story whose story file is in the PR's changed file list, sorted by id.
// The list holds both sides of a rename, so old and new paths both match.
export const changedStories: Strategy = (entries, changedFiles) => {
  const changed = new Set(changedFiles);
  return entries
    .filter((entry) => {
      const path = repoPath(entry);
      return path !== undefined && changed.has(path);
    })
    .map((entry) => entry.id)
    .sort();
};
