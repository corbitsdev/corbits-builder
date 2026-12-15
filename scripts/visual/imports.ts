import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

// The import graph of the app's source, read as text: no type check, no bundler. A file's
// `importers` are the files that import it, which is the direction a change travels.
export type Graph = {
  files: Set<string>;
  importers: Map<string, Set<string>>;
  // Files that only re-export. A change passes through them, but they are not components.
  barrels: Set<string>;
};

// Folders that hold source, and the package names and path aliases that point into them.
export type Layout = {
  roots: string[];
  // A specifier starting with a key is looked for under the value (repo-relative).
  aliases: Record<string, string>;
};

export const LAYOUT: Layout = {
  roots: ["apps/web/src", "packages", "plugins"],
  aliases: { "@plugins/": "plugins/" },
};

const SOURCE = /\.(ts|tsx|css)$/;
const SKIPPED = /(^|\/)(node_modules|dist|storybook-static)\//;

function withoutComments(source: string) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[\s;{}()])\/\/.*$/gm, "$1");
}

const REEXPORTS =
  /^(\s*export\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+["'][^"'\n]+["'];?\s*)+$/;

export const isBarrel = (source: string) =>
  REEXPORTS.test(withoutComments(source));

// Every module specifier a file imports, re-exports or loads with a string-literal `import()`.
// Type-only imports count: a changed type can change what a component renders.
export function parseSpecifiers(source: string) {
  const text = withoutComments(source);
  const found = new Set<string>();
  const statements =
    /\b(?:import|export)\s+(?:type\s+)?(?:[\w*${},\s]+?\s+from\s+)?["']([^"'\n]+)["']/g;
  const dynamic = /\bimport\(\s*["']([^"'\n]+)["']\s*\)/g;
  for (const match of text.matchAll(statements)) found.add(match[1]);
  for (const match of text.matchAll(dynamic)) found.add(match[1]);
  return [...found];
}

type Resolver = (from: string, specifier: string) => string | undefined;

// Resolves a specifier to a repo-relative source file, or nothing for an outside package.
export function makeResolver(
  files: Set<string>,
  layout: Layout,
  workspace: Record<string, { dir: string; exports: Record<string, string> }>,
): Resolver {
  const lookup = (base: string) => {
    const clean = normalize(base);
    const stem = clean.replace(/\.(js|jsx)$/, "");
    for (const candidate of [
      clean,
      `${clean}.ts`,
      `${clean}.tsx`,
      `${stem}.ts`,
      `${stem}.tsx`,
      `${clean}/index.ts`,
      `${clean}/index.tsx`,
    ])
      if (files.has(candidate)) return candidate;
    return undefined;
  };
  return (from, specifier) => {
    if (specifier.startsWith("."))
      return lookup(join(dirname(from), specifier));
    for (const [prefix, target] of Object.entries(layout.aliases))
      if (specifier.startsWith(prefix))
        return lookup(target + specifier.slice(prefix.length));
    for (const [name, pkg] of Object.entries(workspace)) {
      if (specifier !== name && !specifier.startsWith(`${name}/`)) continue;
      const key = specifier === name ? "." : `.${specifier.slice(name.length)}`;
      const direct = pkg.exports[key];
      if (direct) return lookup(join(pkg.dir, direct));
      for (const [pattern, target] of Object.entries(pkg.exports)) {
        const star = pattern.indexOf("*");
        if (star < 0) continue;
        const head = pattern.slice(0, star);
        const tail = pattern.slice(star + 1);
        if (key.startsWith(head) && key.endsWith(tail))
          return lookup(
            join(
              pkg.dir,
              target.replace(
                "*",
                key.slice(head.length, key.length - tail.length),
              ),
            ),
          );
      }
      return lookup(join(pkg.dir, "src/index"));
    }
    return undefined;
  };
}

type Manifest = { name?: string; exports?: unknown };

function exportTargets(exportsField: unknown) {
  const targets: Record<string, string> = {};
  if (typeof exportsField === "string") targets["."] = exportsField;
  else if (exportsField && typeof exportsField === "object")
    for (const [key, value] of Object.entries(exportsField)) {
      const target =
        typeof value === "string"
          ? value
          : value && typeof value === "object"
            ? Object.values(value).find((v) => typeof v === "string")
            : undefined;
      if (typeof target === "string") targets[key] = target;
    }
  return targets;
}

export async function buildGraph(
  root: string,
  layout: Layout = LAYOUT,
): Promise<Graph> {
  const files = new Set<string>();
  for (const base of layout.roots.filter((dir) => existsSync(join(root, dir))))
    for await (const file of new Bun.Glob("**/*.{ts,tsx,css}").scan({
      cwd: join(root, base),
    })) {
      const path = join(base, file);
      if (SOURCE.test(path) && !SKIPPED.test(path)) files.add(path);
    }
  const workspace: Parameters<typeof makeResolver>[2] = {};
  for await (const manifest of new Bun.Glob(
    "{packages,plugins,apps}/*/package.json",
  ).scan({
    cwd: root,
  })) {
    const parsed = (await Bun.file(join(root, manifest)).json()) as Manifest;
    if (parsed.name)
      workspace[parsed.name] = {
        dir: dirname(manifest),
        exports: exportTargets(parsed.exports),
      };
  }
  const resolve = makeResolver(files, layout, workspace);
  const importers = new Map<string, Set<string>>();
  const barrels = new Set<string>();
  await Promise.all(
    [...files].map(async (file) => {
      if (file.endsWith(".css")) return;
      const source = await Bun.file(join(root, file)).text();
      if (isBarrel(source)) barrels.add(file);
      for (const specifier of parseSpecifiers(source)) {
        const target = resolve(file, specifier);
        if (target === undefined || target === file) continue;
        importers.set(target, (importers.get(target) ?? new Set()).add(file));
      }
    }),
  );
  return { files, importers, barrels };
}

// The seeds and every file that imports one of them, directly or through other files.
export function dependents(graph: Graph, seeds: Iterable<string>) {
  const seen = new Set<string>(seeds);
  const queue = [...seen];
  for (let file = queue.pop(); file !== undefined; file = queue.pop())
    for (const importer of graph.importers.get(file) ?? [])
      if (!seen.has(importer)) {
        seen.add(importer);
        queue.push(importer);
      }
  return seen;
}
