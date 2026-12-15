import { basename, dirname, join, normalize } from "node:path";

// "Screen" is the component a story shows. A removed story only says the story file is gone;
// this answers the question a reviewer actually has: is the screen still in the app?
//   present  the component is still in the app, at the same path or moved
//   removed  the component was in the base and is nowhere in the head
//   unknown  the story has no import we can tie to a component; never guessed as removed
export type Screen = "present" | "removed" | "unknown";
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

// Candidate files a story's import of its own component could point at, in the base. A story
// is matched to a component by name. When no import carries the story's name, the plugin
// views it imports (`@plugins/.../view.tsx`) stand in, because those are the screens a plugin
// story shows.
export function componentCandidates(storyPath: string, source: string) {
  const stem = basename(storyPath).replace(/\.stories\.[^.]+$/, "");
  const specifiers = [
    ...source.matchAll(/(?:from\s+|import\(\s*)["']([^"']+)["']/g),
  ].map((match) => match[1] ?? "");
  const byName = candidatesFor(storyPath, specifiers, (specifier) => {
    const bare = basename(specifier).replace(SOURCE, "");
    return bare.startsWith(stem);
  });
  if (byName.length) return byName;
  return candidatesFor(
    storyPath,
    specifiers,
    (specifier) =>
      specifier.startsWith("@plugins/") && specifier.endsWith(".tsx"),
  );
}

function candidatesFor(
  storyPath: string,
  specifiers: string[],
  wanted: (specifier: string) => boolean,
) {
  const found = new Set<string>();
  for (const specifier of specifiers) {
    if (/stories|test|fixtures?|story/.test(specifier)) continue;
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
  // Only candidates that were real files in the base count; the rest are extension guesses.
  const components = componentCandidates(storyPath, source).filter((path) =>
    baseFiles.has(path),
  );
  const component = components[0];
  if (!component) return { screen: "unknown" };
  for (const path of components) {
    if (headFiles.has(path))
      return {
        screen: "present",
        component: path,
        now: path,
        how: "same path",
      };
    const moved = renames.get(path);
    if (moved && headFiles.has(moved))
      return { screen: "present", component: path, now: moved, how: "moved" };
  }
  // Git misses a move when the file changed a lot. The same file name somewhere else is
  // reported as present; an index file name says nothing, so it is not used.
  for (const path of components) {
    const name = basename(path);
    if (name.startsWith("index.")) continue;
    const match = [...headFiles].find((file) => basename(file) === name);
    if (match)
      return {
        screen: "present",
        component: path,
        now: match,
        how: "same file name",
      };
  }
  return { screen: "removed", component };
}

// Reads `git diff --name-status` output into old path to new path for renames.
export function parseRenames(nameStatus: string) {
  const renames = new Map<string, string>();
  for (const line of nameStatus.split("\n")) {
    const [status, from, to] = line.split("\t");
    if (status?.startsWith("R") && from && to) renames.set(from, to);
  }
  return renames;
}

async function git(cwd: string, args: string[]) {
  const child = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const text = await new Response(child.stdout).text();
  if ((await child.exited) !== 0)
    throw new Error(`git ${args.join(" ")} failed`);
  return text;
}

// Everything classification needs from a repository that has both commits.
export async function repositoryFacts(cwd: string, base: string, head: string) {
  const [moves, before, after] = await Promise.all([
    git(cwd, ["diff", "--name-status", ...RENAME_FLAGS, base, head]),
    git(cwd, ["ls-tree", "-r", "--name-only", base]),
    git(cwd, ["ls-tree", "-r", "--name-only", head]),
  ]);
  const lines = (text: string) => text.split("\n").filter(Boolean);
  return {
    renames: parseRenames(moves),
    baseFiles: new Set(lines(before)),
    headFiles: new Set(lines(after)),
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
