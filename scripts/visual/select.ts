import { join, normalize } from "node:path";

export type Entry = {
  id: string;
  type: string;
  tags?: string[];
  importPath?: string;
};
export type Index = { v: number; entries: Record<string, Entry> };
export type Reason = "tagged" | "changed";
export type Selection = {
  ids: string[];
  reasons: Record<string, Reason>;
  // Stories the PR affects that were not captured because of the cap.
  leftOut: string[];
};
// Returns the ids of the stories a set of changed files affects, most relevant first.
export type Strategy = (entries: Entry[], changedFiles: string[]) => string[];

// Stories are built from apps/web, so an import path is relative to it.
export const STORYBOOK_ROOT = "apps/web";
// Extra stories beyond the always-captured set. Kept small so a run fits the CI time limit.
export const CAP = 20;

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

export function selectStories(
  indexes: Index[],
  changedFiles: string[],
  strategy: Strategy = noChangedStories,
  cap = CAP,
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
  // Head is the second index; its stories come first so they rank ahead of removed ones.
  const affected = [
    ...new Set(
      [...indexes]
        .reverse()
        .flatMap((index) => strategy(capturable(index), changedFiles)),
    ),
  ];
  const { kept: added, left } = shareCap(
    prioritise(
      indexes,
      affected.filter((id) => !tagged.has(id)),
    ),
    cap,
  );
  const reasons: Record<string, Reason> = {};
  for (const id of tagged) reasons[id] = "tagged";
  for (const id of affected)
    if (tagged.has(id) || added.includes(id)) reasons[id] = "changed";
  return {
    ids: Object.keys(reasons).sort(),
    reasons,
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
