import { join } from "node:path";

// A scene is one story. Standing scenes have a permanent number in scene-ids.json (S-01 and up);
// any other story gets an ID derived from its name, so a scene added for one PR can still be
// referred to. The variant is not part of the ID: "S-07 desktop-dark" names one image.
export type Registry = Record<string, string>;

export const REGISTERED = /^S-\d{2,}$/;
export const DERIVED = /^H-[0-9A-F]{6}$/;

// A scene keeps its identity when a PR renames or moves its story. scene-aliases.json lists the
// other story IDs the same scene has had or will have. A standing scene is keyed by its number,
// { "S-01": ["screens-signin--sign-in"] }; any other scene by its current story ID,
// { "screens-auth--submitting": ["screens-signin--signing-in"] }.
export type Aliases = Record<string, string[]>;

const STORY = /^[a-z0-9][a-z0-9-]*$/;

function primaryStory(registry: Registry, key: string) {
  return REGISTERED.test(key) ? registry[key] : key;
}

export async function loadAliases(): Promise<Aliases> {
  return Bun.file(join(import.meta.dir, "scene-aliases.json")).json();
}

// Maps every alias to the story the registry names for that scene, so before and after pair up.
export function canonicalStories(registry: Registry, aliases: Aliases) {
  const canonical = new Map<string, string>();
  for (const [scene, stories] of Object.entries(aliases)) {
    const primary = primaryStory(registry, scene);
    if (primary) for (const story of stories) canonical.set(story, primary);
  }
  return (story: string) => canonical.get(story) ?? story;
}

// The stories to capture so a scene that is already being captured is found under either name.
// A standing scene always is, so its earlier names come along. Any other scene is only paired when
// a selection picked one of its names, and an alias never makes a story a pick by itself.
export function aliasedStories(aliases: Aliases, picked: Iterable<string>) {
  const chosen = new Set(picked);
  return Object.entries(aliases).flatMap(([scene, others]) => {
    if (REGISTERED.test(scene)) return others;
    const names = [scene, ...others];
    return names.some((name) => chosen.has(name)) ? names : [];
  });
}

export function aliasProblems(registry: Registry, aliases: Aliases) {
  const problems: string[] = [];
  const primaries = new Set(Object.values(registry));
  const seen = new Set<string>();
  for (const [scene, stories] of Object.entries(aliases)) {
    if (REGISTERED.test(scene) ? !registry[scene] : !STORY.test(scene))
      problems.push(`Alias for unknown scene ${scene}`);
    if (primaries.has(scene))
      problems.push(`${scene} has a number, so key its aliases by that`);
    for (const story of stories) {
      if (!STORY.test(story)) problems.push(`Bad alias ${story}`);
      if (primaries.has(story))
        problems.push(`${story} is a scene's own story, not an alias`);
      if (seen.has(story)) problems.push(`${story} is an alias twice`);
      seen.add(story);
    }
  }
  return problems;
}

export async function loadRegistry(): Promise<Registry> {
  return Bun.file(join(import.meta.dir, "scene-ids.json")).json();
}

export function derivedSceneId(story: string) {
  const hash = new Bun.CryptoHasher("sha1").update(story).digest("hex");
  return `H-${hash.slice(0, 6).toUpperCase()}`;
}

// The ID of a story: its registered number, or a derived one.
export function sceneIds(
  registry: Registry,
  stories: string[],
  aliases: Aliases = {},
) {
  const byStory = new Map(
    Object.entries(registry).map(([id, story]) => [story, id]),
  );
  for (const [key, others] of Object.entries(aliases))
    for (const story of others)
      byStory.set(story, REGISTERED.test(key) ? key : derivedSceneId(key));
  return Object.fromEntries(
    stories.map((story) => [
      story,
      byStory.get(story) ?? derivedSceneId(story),
    ]),
  );
}

// Problems with the registry file itself: bad format, repeats, gaps, or a story registered twice.
export function registryProblems(registry: Registry) {
  const problems: string[] = [];
  const ids = Object.keys(registry);
  const stories = Object.values(registry);
  for (const id of ids) if (!REGISTERED.test(id)) problems.push(`Bad ID ${id}`);
  for (const story of stories)
    if (!/^[a-z0-9][a-z0-9-]*$/.test(story))
      problems.push(`Bad story ${story}`);
  if (new Set(stories).size !== stories.length)
    problems.push("A story has two IDs");
  const numbers = ids.map((id) => Number(id.slice(2))).sort((a, b) => a - b);
  numbers.forEach((n, i) => {
    if (n !== i + 1)
      problems.push(
        `IDs are not consecutive at S-${String(i + 1).padStart(2, "0")}`,
      );
  });
  return problems;
}

// Tagged stories with no registered number: they still get a derived ID, and the report says so.
export function unregistered(registry: Registry, tagged: string[]) {
  const known = new Set(Object.values(registry));
  return tagged.filter((story) => !known.has(story)).sort();
}

// Report order: standing scenes (S-) in number order, then derived ones (H-) in ID order, then
// the variant. It depends only on the IDs, so the same PR always gives the same report.
export function byScene(scenes: Record<string, string>) {
  const key = (pair: { id: string }) => {
    const id = scenes[pair.id] ?? derivedSceneId(pair.id);
    return `${id.startsWith("S-") ? 0 : 1}${id}`;
  };
  return (
    a: { id: string; variant: string },
    b: { id: string; variant: string },
  ) => {
    const left = key(a);
    const right = key(b);
    if (left !== right) return left < right ? -1 : 1;
    return a.variant < b.variant ? -1 : a.variant > b.variant ? 1 : 0;
  };
}
