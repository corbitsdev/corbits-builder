import { dependents, type Graph } from "./imports.ts";
import type { Pages } from "./pages.ts";
import { repoPath, type Entry } from "./select.ts";

export type Role = "self" | "parent" | "page";
export type Pick = { id: string; role: Role; because: string };
export type Roles = {
  picks: Pick[];
  // Pages a change reaches that have no story rendering the whole page.
  noScene: { page: string; because: string }[];
};

const isStory = (file: string) => /\.stories\.(ts|tsx)$/.test(file);
const isTest = (file: string) => /\.test\.(ts|tsx)$/.test(file);
const rank: Record<Role, number> = { page: 0, self: 1, parent: 2 };

// For each changed file, the three things worth showing: the story of the nearest component
// that has one (the changed component, or the component it is part of), the story of the next
// component up that has one (its immediate parent), and one scene for each page it ends up
// in. The component walk goes up through importers a level at a time, passes through barrel
// files, and stops at a page, which has its own role.
export function rolesFor(
  graph: Graph,
  pages: Pages,
  entries: Entry[],
  changedFiles: string[],
): Roles {
  const known = new Set(entries.map((entry) => entry.id));
  const storiesOf = new Map<string, string[]>();
  for (const entry of entries) {
    const file = repoPath(entry);
    if (file !== undefined)
      storiesOf.set(file, [...(storiesOf.get(file) ?? []), entry.id]);
  }
  const pageNames = new Map<string, string[]>();
  for (const [name, page] of Object.entries(pages))
    pageNames.set(page.component, [
      ...(pageNames.get(page.component) ?? []),
      name,
    ]);

  const picks = new Map<string, Pick>();
  const noScene = new Map<string, { page: string; because: string }>();
  const add = (id: string, role: Role, because: string) => {
    const kept = picks.get(id);
    if (!kept || rank[role] < rank[kept.role])
      picks.set(id, { id, role, because });
  };
  // Barrel files are transparent: what imports a barrel imports what the barrel re-exports. So
  // a file's importers, and the stories among them, are found through any barrels above it.
  const above = (file: string) => {
    const components = new Set<string>();
    const stories = new Set<string>();
    const visited = new Set([file]);
    const queue = [file];
    for (let at = queue.pop(); at !== undefined; at = queue.pop())
      for (const importer of graph.importers.get(at) ?? []) {
        if (visited.has(importer)) continue;
        visited.add(importer);
        if (isStory(importer)) stories.add(importer);
        else if (isTest(importer)) continue;
        else if (graph.barrels.has(importer)) queue.push(importer);
        else components.add(importer);
      }
    return {
      components: [...components],
      ids: [...stories].flatMap((story) => storiesOf.get(story) ?? []),
    };
  };

  // A stylesheet, data file or image belongs to the component that imports it, so the
  // component is what changed.
  const asset = /\.(css|json|svg)$/;
  const seeds = new Map<string, string>();
  for (const file of [...new Set(changedFiles)].sort()) {
    if (!graph.files.has(file) || isStory(file) || isTest(file)) continue;
    if (!asset.test(file)) seeds.set(file, file);
    else
      for (const importer of graph.importers.get(file) ?? [])
        if (!isStory(importer) && !isTest(importer) && !seeds.has(importer))
          seeds.set(importer, file);
  }
  for (const [file, cause] of [...seeds].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const because = cause;
    const start = file;
    for (const file of dependents(graph, [start]))
      for (const name of pageNames.get(file) ?? []) {
        const scene = pages[name]?.scene;
        if (scene && known.has(scene)) add(scene, "page", because);
        else if (!noScene.has(name)) noScene.set(name, { page: name, because });
      }
    // The changed file's own stories, then the nearest component above it that has stories
    // (its immediate parent). A page ends the walk: it has its own role.
    if (!pageNames.has(start))
      for (const id of above(start).ids) add(id, "self", because);
    const seen = new Set([start]);
    let level = [start];
    while (level.length > 0) {
      const next: string[] = [];
      const found = new Set<string>();
      for (const file of level) {
        const { components, ids } = above(file);
        if (file !== start && !pageNames.has(file))
          for (const id of ids) found.add(id);
        if (pageNames.has(file)) continue;
        for (const component of components)
          if (!seen.has(component)) {
            seen.add(component);
            next.push(component);
          }
      }
      for (const id of found) add(id, "parent", because);
      if (found.size > 0) break;
      level = next;
    }
  }
  return {
    picks: [...picks.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
    noScene: [...noScene.values()].sort((a, b) => (a.page < b.page ? -1 : 1)),
  };
}
