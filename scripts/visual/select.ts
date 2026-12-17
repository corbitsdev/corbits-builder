import { join, normalize } from "node:path";
import type { Roles } from "./roles.ts";

export type Entry = {
  id: string;
  type: string;
  tags?: string[];
  importPath?: string;
};
export type Index = { v: number; entries: Record<string, Entry> };
// Why a scene is in the run: always captured, its story file changed, or it shows a changed
// component, that component's parent, or a page that component is in.
export type Reason = "tagged" | "changed" | "component" | "parent" | "page";
export type Selection = {
  ids: string[];
  reasons: Record<string, Reason>;
  // The changed file behind each component, parent or page scene.
  because: Record<string, string>;
  // Pages the change reaches that have no story rendering the whole page.
  noScene: Roles["noScene"];
  // Stories the PR affects that were not captured because of the cap.
  leftOut: string[];
};
// Returns the ids of the stories a set of changed files affects, most relevant first.
export type Strategy = (entries: Entry[], changedFiles: string[]) => string[];

// Stories are built from apps/web, so an import path is relative to it.
export const STORYBOOK_ROOT = "apps/web";
// Extra stories beyond the always-captured set. Kept small so a run fits the CI time limit.
export const CAP = 25;

export function repoPath(entry: Entry) {
  return entry.importPath
    ? normalize(join(STORYBOOK_ROOT, entry.importPath))
    : undefined;
}

// Replace this to change which stories a PR's changes add. No strategy adds none.
export const noChangedStories: Strategy = () => [];

// Splits the affected stories for the cap into two lists: those on only one side (net new or
// removed) and those on both. Within each list the stories are dealt out one file at a time, so
// a single large file cannot use the whole share while the others get none.
export function prioritise(indexes: Index[], affected: string[]) {
  const [base, head] = indexes;
  const entries = new Map(
    indexes
      .flatMap((index) => Object.values(index.entries))
      .map((e) => [e.id, e]),
  );
  const oneSided = (id: string) =>
    indexes.length > 1 &&
    Boolean(base?.entries[id]) !== Boolean(head?.entries[id]);
  const deal = (ids: string[]) => {
    const files = new Map<string, string[]>();
    for (const id of [...ids].sort()) {
      const entry = entries.get(id);
      const file = (entry && repoPath(entry)) ?? "";
      files.set(file, [...(files.get(file) ?? []), id]);
    }
    const queues = [...files.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
    const order: string[] = [];
    for (let round = 0; queues.some(([, q]) => q.length > round); round++)
      for (const [, queue] of queues) {
        const id = queue[round];
        if (id) order.push(id);
      }
    return order;
  };
  return {
    oneSided: deal(affected.filter(oneSided)),
    both: deal(affected.filter((id) => !oneSided(id))),
  };
}

// The cap is shared: half for stories on both sides (which can show a real change), half for
// net new and removed ones (which always differ). A side that needs less gives the rest back.
export function shareCap(
  lists: { oneSided: string[]; both: string[] },
  cap: number,
) {
  const both = Math.min(lists.both.length, Math.floor(cap / 2));
  const one = Math.min(lists.oneSided.length, cap - both);
  const bothTaken = Math.min(lists.both.length, cap - one);
  return {
    kept: [...lists.oneSided.slice(0, one), ...lists.both.slice(0, bothTaken)],
    left: [...lists.oneSided.slice(one), ...lists.both.slice(bothTaken)],
  };
}

const ROLE_REASON = {
  self: "component",
  parent: "parent",
  page: "page",
} as const;
// Pages come first, since a page is what a reviewer recognises, then the changed components, then
// the changed story files (which hold the net new and removed stories that always differ), and
// last the parents of changed components.
const TIERS = ["page", "component", "changed", "parent"] as const;
// Each tier is guaranteed this many scenes when it has them, so a wide change cannot crowd one
// kind out. A tier with fewer candidates leaves its share to the pool, which the rest of the cap
// fills in the order above.
export const MINIMUMS: Record<(typeof TIERS)[number], number> = {
  page: 5,
  component: 8,
  changed: 5,
  parent: 2,
};

export function selectStories(
  indexes: Index[],
  changedFiles: string[],
  strategy: Strategy = noChangedStories,
  cap = CAP,
  roles: Roles = { picks: [], noScene: [] },
): Selection {
  const stories = (index: Index) =>
    Object.values(index.entries).filter((entry) => entry.type === "story");
  // Stories with a play function assert interactions that do not hold in a capture, which is
  // why none are tagged. They are not offered to the strategy either, so a changed file near
  // one cannot make the run fail.
  const capturable = (index: Index) =>
    stories(index).filter((entry) => !entry.tags?.includes("play-fn"));
  const tagged = new Set(
    indexes.flatMap((index) =>
      stories(index)
        .filter((entry) => entry.tags?.includes("visual"))
        .map((entry) => entry.id),
    ),
  );
  const capturableIds = new Set(
    indexes.flatMap((index) => capturable(index).map((entry) => entry.id)),
  );
  // Head is the second index; its stories come first so they rank ahead of removed ones.
  const fromStrategy = [
    ...new Set(
      [...indexes]
        .reverse()
        .flatMap((index) => strategy(capturable(index), changedFiles)),
    ),
  ];
  const tierOf = new Map<string, (typeof TIERS)[number]>();
  const because: Record<string, string> = {};
  for (const id of fromStrategy) tierOf.set(id, "changed");
  for (const pick of roles.picks) {
    if (!capturableIds.has(pick.id)) continue;
    const tier = ROLE_REASON[pick.role];
    const kept = tierOf.get(pick.id);
    // A story whose own file changed is not demoted by also being a parent.
    if (kept !== undefined && TIERS.indexOf(kept) < TIERS.indexOf(tier))
      continue;
    tierOf.set(pick.id, tier);
    because[pick.id] = pick.because;
  }
  const added: string[] = [];
  let room = cap;
  const pool: string[][] = [];
  for (const tier of TIERS) {
    const ids = [...tierOf.entries()]
      .filter(([id, found]) => found === tier && !tagged.has(id))
      .map(([id]) => id);
    const { kept, left: over } = shareCap(
      prioritise(indexes, ids),
      Math.min(MINIMUMS[tier], room),
    );
    added.push(...kept);
    room -= kept.length;
    pool.push(over);
  }
  const left: string[] = [];
  for (const ids of pool) {
    const { kept, left: over } = shareCap(prioritise(indexes, ids), room);
    added.push(...kept);
    left.push(...over);
    room -= kept.length;
  }
  const reasons: Record<string, Reason> = {};
  for (const id of tagged) reasons[id] = "tagged";
  for (const [id, tier] of tierOf)
    if (tagged.has(id) || added.includes(id)) reasons[id] = tier;
  for (const id of Object.keys(because)) if (!reasons[id]) delete because[id];
  return {
    ids: Object.keys(reasons).sort(),
    reasons,
    because,
    noScene: roles.noScene,
    leftOut: left.sort(),
  };
}

export function parseChangedFiles(text: string) {
  return [
    ...new Set(
      text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}
