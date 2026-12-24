import { existsSync } from "node:fs";
import { join } from "node:path";

// Who imports whom, read from dependency-cruiser with the repo's own settings, so the picker
// resolves paths, aliases and assets the way the boundary check does.
export type Graph = {
  files: Set<string>;
  // A file and the files that import it.
  importers: Map<string, Set<string>>;
};

const binary = join(import.meta.dir, "../../node_modules/.bin/depcruise");

type Cruise = {
  modules?: { source: string; dependencies?: { resolved?: string }[] }[];
};

export async function cruise(
  root: string,
  {
    config = ".dependency-cruiser.cjs",
    directories = ["apps", "packages", "plugins"],
  } = {},
): Promise<Graph> {
  const child = Bun.spawn(
    [
      binary,
      "--config",
      config,
      "--output-type",
      "json",
      ...directories.filter((directory) => existsSync(join(root, directory))),
    ],
    { cwd: root, stdout: "pipe", stderr: "pipe" },
  );
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  // It exits non-zero when a boundary rule is broken; the graph is still complete.
  await child.exited;
  let parsed: Cruise;
  try {
    parsed = JSON.parse(out);
  } catch {
    const reason = err.split("\n").find((line) => line.trim()) ?? "no output";
    throw new Error(
      `dependency-cruiser gave no graph: ${reason.slice(0, 200)}`,
    );
  }
  const files = new Set<string>();
  const importers = new Map<string, Set<string>>();
  for (const module of parsed.modules ?? []) {
    files.add(module.source);
    for (const dependency of module.dependencies ?? []) {
      if (!dependency.resolved) continue;
      files.add(dependency.resolved);
      const set = importers.get(dependency.resolved) ?? new Set<string>();
      set.add(module.source);
      importers.set(dependency.resolved, set);
    }
  }
  return { files, importers };
}
