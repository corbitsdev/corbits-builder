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
  const storiesRendering = (file: string) =>
    [...(graph.importers.get(file) ?? [])]
      .filter(isStory)
      .flatMap((story) => storiesOf.get(story) ?? []);

  const changed = [...new Set(changedFiles)]
    .filter((file) => graph.files.has(file) && !isStory(file) && !isTest(file))
    .sort();
  for (const because of changed) {
    for (const file of dependents(graph, [because]))
      for (const name of pageNames.get(file) ?? []) {
        const scene = pages[name]?.scene;
        if (scene && known.has(scene)) add(scene, "page", because);
        else if (!noScene.has(name)) noScene.set(name, { page: name, because });
      }
    const seen = new Set([because]);
    let level = [because];
    let role: Role = "self";
    while (level.length > 0) {
      const next: string[] = [];
      const found = new Set<string>();
      for (const file of level) {
        if (pageNames.has(file)) continue;
        if (!graph.barrels.has(file))
          for (const id of storiesRendering(file)) found.add(id);
        for (const importer of graph.importers.get(file) ?? [])
          if (!seen.has(importer) && !isStory(importer) && !isTest(importer)) {
            seen.add(importer);
            next.push(importer);
          }
      }
      for (const id of found) add(id, role, because);
      if (found.size > 0) {
        if (role === "parent") break;
        role = "parent";
      }
      level = next;
    }
  }
  return {
    picks: [...picks.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
    noScene: [...noScene.values()].sort((a, b) => (a.page < b.page ? -1 : 1)),
  };
}
