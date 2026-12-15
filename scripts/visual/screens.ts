import { basename, dirname, join, normalize } from "node:path";
import { git, lines } from "./worktree.ts";

// "Screen" is the component a story shows. A removed story only says the story file is gone;
// this answers the question a reviewer actually has: is the component file still there?
//   present   the component file is still in the head, at the same path or by git's rename
//   possible  a file with the same name is new in the head; a guess, not a finding
//   removed   the component file was in the base and is nowhere in the head
//   unknown   the story has no import we can tie to a component; never guessed as removed
// All of these are about files. None says the screen can be reached in the running app.
export type Screen = "present" | "possible" | "removed" | "unknown";
export type Verdict = {
  screen: Screen;
  // The component's path in the base, and where it is now (when it is present).
  component?: string;
  now?: string;
  how?: "same path" | "moved" | "same file name";
};

// Rename detection is sensitive to its settings: on a large diff the default finds fewer moves
// than a 30% similarity threshold with no limit on the number of candidates. These are pinned
// so a git default cannot silently change the result.
export const RENAME_FLAGS = ["-M30%", "-l0"] as const;

const EXTENSIONS = [".tsx", ".ts", "/index.tsx", "/index.ts"];
const SOURCE = /\.(tsx?|jsx?)$/;

// Imports that are test or story scaffolding, not the screen: `x.stories`, `x.test`, `x.testing`,
// `x.fixtures`, a `fixtures` folder, or `screen-story`. Matched per name part, so `./Latest` and
// `../contest/Foo` are not caught.
const SCAFFOLDING = /(^|[/.-])(stories|story|test|testing|fixtures?)([/.-]|$)/;

type Candidates = {
  paths: string[];
  // Plugin views stand in for the screen when no import carries the story's name. Several of
  // them can disagree, so every one must agree before the verdict is anything but unknown.
  standIn: boolean;
};

// Candidate files a story's import of its own component could point at, in the base. A story
// is matched to a component by name: an import named exactly like the story (or `.view`) first,
// then any import that starts with the story's name. When none carries the name, the plugin
// views it imports (`@plugins/.../view.tsx`) stand in, because those are the screens a plugin
// story shows.
export function componentCandidates(
  storyPath: string,
  source: string,
): Candidates {
  const stem = basename(storyPath).replace(/\.stories\.[^.]+$/, "");
  const specifiers = [
    ...source.matchAll(/(?:from\s+|import\(\s*)["']([^"']+)["']/g),
  ].map((match) => match[1] ?? "");
  const bareOf = (specifier: string) => basename(specifier).replace(SOURCE, "");
  const exact = candidatesFor(storyPath, specifiers, (specifier) => {
    const bare = bareOf(specifier);
    return bare === stem || bare === `${stem}.view`;
  });
  if (exact.length) return { paths: exact, standIn: false };
  const named = candidatesFor(storyPath, specifiers, (specifier) =>
    bareOf(specifier).startsWith(stem),
  );
  if (named.length) return { paths: named, standIn: false };
  return {
    paths: candidatesFor(
      storyPath,
      specifiers,
      (specifier) =>
        specifier.startsWith("@plugins/") && specifier.endsWith(".tsx"),
    ),
    standIn: true,
  };
}

function candidatesFor(
  storyPath: string,
  specifiers: string[],
  wanted: (specifier: string) => boolean,
) {
  const found = new Set<string>();
  for (const specifier of specifiers) {
    if (SCAFFOLDING.test(specifier)) continue;
    const alias = specifier.startsWith("@plugins/");
    if (!alias && !specifier.startsWith(".")) continue;
    if (!wanted(specifier)) continue;
    const path = alias
      ? join("plugins", specifier.slice("@plugins/".length))
      : normalize(join(dirname(storyPath), specifier));
    const base = path.replace(SOURCE, "");
    if (SOURCE.test(path)) found.add(path);
    for (const extension of EXTENSIONS) found.add(base + extension);
  }
  return [...found];
}

export function classifyStory({
  storyPath,
  source,
  renames,
  baseFiles,
  headFiles,
}: {
  storyPath: string;
  source: string;
  // Old path to new path, from git's rename detection between base and head.
  renames: ReadonlyMap<string, string>;
  baseFiles: ReadonlySet<string>;
  headFiles: ReadonlySet<string>;
}): Verdict {
  const candidates = componentCandidates(storyPath, source);
  // Only candidates that were real files in the base count; the rest are extension guesses.
  const components = candidates.paths.filter((path) => baseFiles.has(path));
  const component = components[0];
  if (!component) return { screen: "unknown" };
  const verdicts = components.map((path) =>
    classifyComponent(path, renames, baseFiles, headFiles),
  );
  if (candidates.standIn) {
    if (verdicts.every((verdict) => verdict.screen === "removed"))
      return { screen: "removed", component };
    // A plugin view only stands in for the screen: it is not the component the story imported,
    // so even when every view is still there the match is a guess.
    const first = verdicts[0];
    const found = verdicts.every(
      (verdict) =>
        verdict.screen === "present" || verdict.screen === "possible",
    );
    return found && first
      ? { ...first, screen: "possible" }
      : { screen: "unknown" };
  }
  return (
    verdicts.find((verdict) => verdict.screen === "present") ??
    verdicts.find((verdict) => verdict.screen === "possible") ?? {
      screen: "removed",
      component,
    }
  );
}

function classifyComponent(
  path: string,
  renames: ReadonlyMap<string, string>,
  baseFiles: ReadonlySet<string>,
  headFiles: ReadonlySet<string>,
): Verdict {
  if (headFiles.has(path))
    return { screen: "present", component: path, now: path, how: "same path" };
  const moved = renames.get(path);
  if (moved && headFiles.has(moved))
    return { screen: "present", component: path, now: moved, how: "moved" };
  // Git misses a move when the file changed a lot. A file with the same name that is new in the
  // head, and the only one, is taken as the moved component. A file that was already in the base
  // is another component, an index file name says nothing, and two matches cannot be told apart.
  const name = basename(path);
  if (!name.startsWith("index.")) {
    const matches = [...headFiles].filter(
      (file) => basename(file) === name && !baseFiles.has(file),
    );
    const [only] = matches;
    if (matches.length === 1 && only)
      return {
        screen: "possible",
        component: path,
        now: only,
        how: "same file name",
      };
  }
  return { screen: "removed", component: path };
}

// Reads `git diff --name-status -z` output into old path to new path for renames. The -z form
// keeps paths with spaces, tabs or non-ASCII characters exactly as they are.
export function parseRenames(nameStatus: string) {
  const renames = new Map<string, string>();
  const parts = nameStatus.split("\0");
  for (let i = 0; i < parts.length;) {
    const status = parts[i] ?? "";
    if (status.startsWith("R") || status.startsWith("C")) {
      const from = parts[i + 1];
      const to = parts[i + 2];
      if (status.startsWith("R") && from && to) renames.set(from, to);
      i += 3;
    } else i += 2;
  }
  return renames;
}

// Everything classification needs from a repository that has the base commit. The head is a
// commit, or with `workingTree` the files on disk: tracked and untracked, staged or not.
export async function repositoryFacts(
  cwd: string,
  base: string,
  head: string,
  { workingTree = false }: { workingTree?: boolean } = {},
) {
  const [moves, before, after, deleted] = await Promise.all([
    git(cwd, [
      "diff",
      "--name-status",
      "-z",
      ...RENAME_FLAGS,
      base,
      ...(workingTree ? [] : [head]),
    ]),
    git(cwd, ["ls-tree", "-r", "--name-only", "-z", base]),
    workingTree
      ? git(cwd, [
          "ls-files",
          "-z",
          "--cached",
          "--others",
          "--exclude-standard",
        ])
      : git(cwd, ["ls-tree", "-r", "--name-only", "-z", head]),
    workingTree ? git(cwd, ["ls-files", "-z", "--deleted"]) : "",
  ]);
  const gone = new Set(lines(deleted));
  return {
    renames: parseRenames(moves),
    baseFiles: new Set(lines(before)),
    headFiles: new Set(lines(after).filter((file) => !gone.has(file))),
    readBase: (path: string) => git(cwd, ["show", `${base}:${path}`]),
  };
}

export type Facts = Awaited<ReturnType<typeof repositoryFacts>>;

// A verdict for each story ID. A story whose file cannot be found or read is unknown.
export async function classifyStories(
  ids: readonly string[],
  storyFile: (id: string) => string | undefined,
  facts: Pick<Facts, "renames" | "baseFiles" | "headFiles" | "readBase">,
) {
  const verdicts = new Map<string, Verdict>();
  for (const id of new Set(ids)) {
    const storyPath = storyFile(id);
    let source: string | undefined;
    try {
      source = storyPath ? await facts.readBase(storyPath) : undefined;
    } catch {
      source = undefined;
    }
    verdicts.set(
      id,
      storyPath && source !== undefined
        ? classifyStory({
            storyPath,
            source,
            renames: facts.renames,
            baseFiles: facts.baseFiles,
            headFiles: facts.headFiles,
          })
        : { screen: "unknown" },
    );
  }
  return verdicts;
}
