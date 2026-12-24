import type { Graph } from "./graph.ts";
import type { Index } from "./capture.ts";
import { rank, storyFile, type Pages } from "./rank.ts";

// The changed list is NUL-separated, so names with quotes or non-ASCII survive.
export const parseChangedFiles = (text: string) =>
  text.split("\0").filter(Boolean);

// Files every story loads: the preview (global styles, decorators, installed screens), the
// Storybook config and the Vite config Storybook builds with. A change that reaches one of them,
// through any chain of imports, reaches every story.
export const GLOBAL = [
  "apps/web/.storybook/preview.tsx",
  "apps/web/.storybook/main.ts",
  "apps/web/vite.config.ts",
];

// The preview loads these from every plugin with import.meta.glob (screen-files.ts), which
// dependency-cruiser does not follow. A plugin's view is left out: stories import it directly.
const PREVIEW_GLOBBED =
  /^plugins\/[^/]+\/(plugin\.ts|src\/[^/]+\/definition\.ts)$/;

// Build inputs that are not imported: dependency versions, patches, TypeScript settings. They
// are the same paths visual.yml runs on besides source, and they can change any story.
const BUILD_INPUT =
  /(^|\/)(package\.json|tsconfig[^/]*\.json)$|^(bun\.lock|bunfig\.toml)$|^(patches|vendor)\//;

// The stories that import a changed file, directly or through other files. Stories with a play
// function wait for an interaction to finish and can fail to finish in an automated run, so they
// are returned as `omitted` instead.
export function reach(graph: Graph, index: Index, changed: string[]) {
  const storiesIn = new Map<string, string[]>();
  const interactive = new Set<string>();
  const all: string[] = [];
  for (const entry of Object.values(index.entries)) {
    if (entry.type !== "story") continue;
    all.push(entry.id);
    if (entry.tags?.includes("play-fn")) interactive.add(entry.id);
    const file = storyFile(entry.importPath);
    storiesIn.set(file, [...(storiesIn.get(file) ?? []), entry.id]);
  }
  const reached = new Set<string>();
  const omitted = new Set<string>();
  const seen = new Set(changed);
  // The queue grows while it is walked, so this visits every file that imports a changed one.
  const queue = [...seen];
  for (const file of queue) {
    for (const id of storiesIn.get(file) ?? [])
      if (interactive.has(id)) omitted.add(id);
      else reached.add(id);
    for (const importer of graph.importers.get(file) ?? [])
      if (!seen.has(importer)) {
        seen.add(importer);
        queue.push(importer);
      }
  }
  const everything =
    [...seen].some((file) => PREVIEW_GLOBBED.test(file)) ||
    changed.some((file) => BUILD_INPUT.test(file)) ||
    GLOBAL.some((file) => seen.has(file));
  if (everything)
    for (const id of all)
      if (interactive.has(id)) omitted.add(id);
      else reached.add(id);
  return { reached, omitted, files: seen, everything };
}

// Merges what each revision reaches (a deleted file only reaches stories in the base), then keeps
// the closest to the change if there are more than a run captures.
export function select(
  graphs: Graph[],
  indexes: Index[],
  changed: string[],
  options: { pages?: Pages; cap?: number } = {},
) {
  const reached = new Set<string>();
  const omitted = new Set<string>();
  const files = new Set<string>();
  let everything = false;
  graphs.forEach((graph, position) => {
    const found = reach(
      graph,
      indexes[position] ?? { v: 5, entries: {} },
      changed,
    );
    for (const id of found.reached) reached.add(id);
    for (const id of found.omitted) omitted.add(id);
    for (const file of found.files) files.add(file);
    everything ||= found.everything;
  });
  // A story with a play function in either revision is not captured in either, also when only
  // one revision reaches it.
  for (const index of indexes)
    for (const entry of Object.values(index.entries))
      if (entry.tags?.includes("play-fn") && reached.has(entry.id))
        omitted.add(entry.id);
  for (const id of omitted) reached.delete(id);
  const { kept, leftOut } = rank([...reached].sort(), {
    ...options,
    graphs,
    indexes,
    changed,
    reachedFiles: files,
    everything,
  });
  return { ids: kept, playOmitted: omitted.size, leftOut };
}

// Images and fonts that no import leads to (public assets), so a change to one cannot choose a
// story.
const MEDIA = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg|woff2?|ttf|otf|eot)$/i;
export const UNFOLLOWED_LIMIT = 50;

export function unfollowed(changed: string[], graphs: Graph[]) {
  const files = [...new Set(changed)]
    .filter(
      (file) =>
        MEDIA.test(file) &&
        /^(apps|packages|plugins)\//.test(file) &&
        !graphs.some((graph) => graph.files.has(file)),
    )
    .sort();
  return { files: files.slice(0, UNFOLLOWED_LIMIT), total: files.length };
}
