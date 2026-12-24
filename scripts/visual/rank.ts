import { join, normalize } from "node:path";
import type { Index } from "./capture.ts";
import type { Graph } from "./graph.ts";

// Which affected stories a run keeps when there are more than it can capture.

// The most stories one run captures.
export const CAP = 80;

// A page is a route-level component, and its scene is the story that renders the whole of it.
// A scene is picked only when a change reaches its page, never on every run.
export type Pages = Record<string, { component: string; scene: string }>;

// Best first: a page is what a reviewer recognises, then the story files the change edits, then
// the nearest component with stories above each changed file, then the next one up.
const TIERS = ["page", "changed", "component", "parent"] as const;
type Tier = (typeof TIERS)[number];
// Each tier is guaranteed this many places when it has them, so a wide change cannot crowd one
// kind out. What a tier does not use goes to the others, then to everything further away.
const MINIMUMS: Record<Tier, number> = {
  page: 8,
  changed: 20,
  component: 30,
  parent: 10,
};

export const storyFile = (importPath: string) =>
  // Storybook writes story paths relative to the app that runs it.
  normalize(join("apps/web", importPath));

// A file's distance from one changed file: the number of imports between them. A barrel
// (index.ts) only passes a change on, so it does not count.
function distances(graph: Graph, start: string) {
  const found = new Map([[start, 0]]);
  const queue = [start];
  for (const file of queue)
    for (const importer of graph.importers.get(file) ?? []) {
      const next =
        (found.get(file) ?? 0) + (importer.endsWith("/index.ts") ? 0 : 1);
      if (next < (found.get(importer) ?? Infinity)) {
        found.set(importer, next);
        queue.push(importer);
      }
    }
  return found;
}

// How close each story file is to the change: its tier, and its distance for ordering.
function closeness(graphs: Graph[], files: Set<string>, changed: string[]) {
  const tiers = new Map<string, Tier>();
  const nearest = new Map<string, number>();
  const offer = (file: string, tier: Tier) => {
    const kept = tiers.get(file);
    if (!kept || TIERS.indexOf(tier) < TIERS.indexOf(kept))
      tiers.set(file, tier);
  };
  for (const graph of graphs)
    for (const start of changed) {
      const found = distances(graph, start);
      const levels = new Map<number, string[]>();
      for (const [file, distance] of found) {
        if (!files.has(file)) continue;
        nearest.set(file, Math.min(distance, nearest.get(file) ?? Infinity));
        if (distance === 0) offer(file, "changed");
        else levels.set(distance, [...(levels.get(distance) ?? []), file]);
      }
      const [component, parent] = [...levels.keys()].sort((a, b) => a - b);
      for (const file of levels.get(component ?? -1) ?? [])
        offer(file, "component");
      for (const file of levels.get(parent ?? -1) ?? []) offer(file, "parent");
    }
  return { tiers, nearest };
}

// Deals one story from each file in turn, so one large file cannot take the whole share. Nearer
// files are dealt first.
function deal(
  ids: string[],
  fileOf: (id: string) => string,
  nearest: Map<string, number>,
) {
  const queues = new Map<string, string[]>();
  for (const id of [...ids].sort())
    queues.set(fileOf(id), [...(queues.get(fileOf(id)) ?? []), id]);
  const order = [...queues].sort(
    ([a], [b]) =>
      (nearest.get(a) ?? Infinity) - (nearest.get(b) ?? Infinity) ||
      (a < b ? -1 : 1),
  );
  const dealt: string[] = [];
  for (let round = 0; order.some(([, queue]) => queue.length > round); round++)
    for (const [, queue] of order) {
      const id = queue[round];
      if (id) dealt.push(id);
    }
  return dealt;
}

export function rank(
  ids: string[],
  {
    graphs,
    indexes,
    changed,
    pages = {},
    reachedFiles,
    everything,
    cap = CAP,
  }: {
    graphs: Graph[];
    indexes: Index[];
    changed: string[];
    pages?: Pages;
    // Every file a changed file leads to, and whether the change reaches all stories.
    reachedFiles: Set<string>;
    everything: boolean;
    cap?: number;
  },
) {
  if (ids.length <= cap) return { kept: ids, leftOut: [] };
  const fileOf = new Map<string, string>();
  for (const index of indexes)
    for (const entry of Object.values(index.entries))
      fileOf.set(entry.id, storyFile(entry.importPath));
  const file = (id: string) => fileOf.get(id) ?? "";
  const { tiers, nearest } = closeness(
    graphs,
    new Set(fileOf.values()),
    changed,
  );
  const scenes = new Set(
    Object.values(pages)
      .filter((page) => everything || reachedFiles.has(page.component))
      .map((page) => page.scene),
  );
  const tierOf = (id: string) =>
    scenes.has(id) ? "page" : tiers.get(file(id));
  // A story on one side only is new or removed and always differs; one on both sides is where a
  // real change shows. Neither is allowed to fill a tier's share alone.
  const oneSided = (id: string) =>
    indexes.length > 1 &&
    Boolean(indexes[0]?.entries[id]) !== Boolean(indexes[1]?.entries[id]);
  const ordered = (list: string[]) => {
    const added = deal(list.filter(oneSided), file, nearest);
    const both = deal(
      list.filter((id) => !oneSided(id)),
      file,
      nearest,
    );
    const mixed: string[] = [];
    for (let at = 0; at < Math.max(added.length, both.length); at++)
      for (const id of [both[at], added[at]]) if (id) mixed.push(id);
    return mixed;
  };
  const queues = TIERS.map((tier) =>
    ordered(ids.filter((id) => tierOf(id) === tier)),
  );
  const kept: string[] = [];
  for (const [position, tier] of TIERS.entries())
    kept.push(
      ...(queues[position]?.splice(
        0,
        Math.min(MINIMUMS[tier], cap - kept.length),
      ) ?? []),
    );
  const rest = [...queues.flat(), ...ordered(ids.filter((id) => !tierOf(id)))];
  kept.push(...rest.slice(0, cap - kept.length));
  const chosen = new Set(kept);
  return {
    kept: kept.sort(),
    leftOut: ids.filter((id) => !chosen.has(id)).sort(),
  };
}
