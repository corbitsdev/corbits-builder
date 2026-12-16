import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

// The import graph of the app's source, read as text: no type check, no bundler. A file's
// `importers` are the files that import it, which is the direction a change travels.
export type Graph = {
  files: Set<string>;
  importers: Map<string, Set<string>>;
  // Files that only re-export. A change passes through them, but they are not components.
  barrels: Set<string>;
  // What the build could not read or place, so a quiet gap in the graph shows up in the report.
  notes: GraphNotes;
};

export type GraphNotes = {
  // Larger than MAX_SOURCE_BYTES, so not read.
  oversized: string[];
  // Bun's own scanner rejected the file; only the text-based parse covered it.
  unscanned: string[];
  // A relative import of a source file that matches no file in the graph.
  unresolved: { from: string; specifier: string }[];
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

const SOURCE = /\.(ts|tsx|css|json|svg)$/;
// A relative import that should name a file the graph holds (not an image or a font).
const LOCAL_SOURCE =
  /^\.\.?\/(?:[^?#]*\/)?[^/.?#]+(?:\.(?:[cm]?[jt]sx?|css|json|svg))?$/;
const SKIPPED = /(^|\/)(node_modules|dist|storybook-static)\//;
// Source is untrusted (a fork's pull request), so a file larger than this is not read.
export const MAX_SOURCE_BYTES = 512 * 1024;
// How far past `import` or `export` the specifier of a statement can be.
const STATEMENT_SPAN = 4000;
const MARK = "\u0001";

// The source with comments removed, template literals blanked, and each quoted string replaced
// by a numbered mark, so no later pattern can be fooled by a quote, `//` or `/*` inside one.
function tokenise(source: string) {
  const strings: string[] = [];
  let text = "";
  for (let i = 0; i < source.length;) {
    const char = source[i];
    const next = source[i + 1];
    if (char === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      i = end < 0 ? source.length : end;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 2;
      text += " ";
    } else if (char === '"' || char === "'" || char === "`") {
      let j = i + 1;
      let depth = 0;
      while (j < source.length) {
        const here = source[j];
        if (here === "\\") j += 2;
        else if (char === "`" && here === "$" && source[j + 1] === "{") {
          depth++;
          j += 2;
        } else if (char === "`" && depth > 0 && here === "}") {
          depth--;
          j++;
        } else if (here === char && depth === 0) break;
        else if (here === "\n" && char !== "`") break;
        else j++;
      }
      if (char === "`") text += " ";
      else {
        text += `${MARK}${strings.length}${MARK}`;
        strings.push(source.slice(i + 1, j));
      }
      i = j + 1;
    } else {
      text += char;
      i++;
    }
  }
  return { text, strings };
}

const REQUIRE = new RegExp(`\\brequire\\s*\\(\\s*(?=${MARK})`, "g");
const MARKED = new RegExp(`^${MARK}(\\d+)${MARK}`);
const REEXPORTS = new RegExp(
  `^(?:\\s*export\\s+(?:type\\s+)?(?:\\*(?:\\s+as\\s+\\w+)?|\\{[^}]*\\})\\s*from\\s*${MARK}\\d+${MARK};?)+\\s*$`,
);

export const isBarrel = (source: string) =>
  source.length <= MAX_SOURCE_BYTES && REEXPORTS.test(tokenise(source).text);

// Every module specifier a file imports, re-exports, `require`s or loads with a string-literal
// `import()`. Type-only imports count: a changed type can change what a component renders.
export function parseSpecifiers(source: string) {
  if (source.length > MAX_SOURCE_BYTES) return [];
  const { text, strings } = tokenise(source);
  const found = new Set<string>();
  const take = (mark: RegExpMatchArray | null) => {
    const value = mark && strings[Number(mark[1])];
    if (value) found.add(value);
  };
  for (const keyword of text.matchAll(/\b(?:import|export)\b/g)) {
    const from = keyword.index + keyword[0].length;
    const window = text.slice(from, from + STATEMENT_SPAN);
    const open = window.match(/^\s*\(\s*/);
    if (open) {
      if (keyword[0] === "import")
        take(window.slice(open[0].length).match(MARKED));
      continue;
    }
    const first = window.indexOf(MARK);
    const end = window.indexOf(";");
    if (first < 0 || (end >= 0 && end < first)) continue;
    const between = window.slice(0, first);
    if (/^\s*$/.test(between) || /\bfrom\s*$/.test(between))
      take(window.slice(first).match(MARKED));
  }
  for (const call of text.matchAll(REQUIRE))
    take(text.slice(call.index + call[0].length).match(MARKED));
  return [...found];
}

// Every specifier Bun's transpiler finds, which reads JSX text and regex literals correctly where
// the text-based parse above can lose the rest of a line after a stray quote. It drops type-only
// imports, so the two are combined. Undefined when the file does not transpile.
export function scanSpecifiers(source: string) {
  if (source.length > MAX_SOURCE_BYTES) return [];
  try {
    return new Bun.Transpiler({ loader: "tsx" })
      .scanImports(source)
      .map((found) => found.path);
  } catch {
    return undefined;
  }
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
      return specifier === name
        ? lookup(join(pkg.dir, "src/index"))
        : undefined;
    }
    return undefined;
  };
}

type Manifest = { name?: string; exports?: unknown };

// The file a conditional export points at: import, then default, then require, never a type file.
function conditionTarget(conditions: object) {
  const record = conditions as Record<string, unknown>;
  const ordered = [
    ...["import", "default", "require"].map((key) => record[key]),
    ...Object.values(record),
  ];
  return ordered.find(
    (value): value is string =>
      typeof value === "string" && !/\.d\.[cm]?ts$/.test(value),
  );
}

function exportTargets(exportsField: unknown) {
  const targets: Record<string, string> = {};
  if (typeof exportsField === "string") targets["."] = exportsField;
  else if (exportsField && typeof exportsField === "object")
    for (const [key, value] of Object.entries(exportsField)) {
      const target =
        typeof value === "string"
          ? value
          : value && typeof value === "object"
            ? conditionTarget(value)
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
    for await (const file of new Bun.Glob("**/*.{ts,tsx,css,json,svg}").scan({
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
    const parsed = await Bun.file(join(root, manifest))
      .json()
      .then(
        (value: unknown) =>
          (value && typeof value === "object" ? value : {}) as Manifest,
        (): Manifest => ({}),
      );
    if (typeof parsed.name === "string")
      workspace[parsed.name] = {
        dir: dirname(manifest),
        exports: exportTargets(parsed.exports),
      };
  }
  const resolve = makeResolver(files, layout, workspace);
  const importers = new Map<string, Set<string>>();
  const barrels = new Set<string>();
  const notes: GraphNotes = { oversized: [], unscanned: [], unresolved: [] };
  await Promise.all(
    [...files].map(async (file) => {
      if (!/\.(ts|tsx)$/.test(file)) return;
      const handle = Bun.file(join(root, file));
      if (handle.size > MAX_SOURCE_BYTES) {
        notes.oversized.push(file);
        return;
      }
      const source = await handle.text();
      if (isBarrel(source)) barrels.add(file);
      const scanned = scanSpecifiers(source);
      if (scanned === undefined) notes.unscanned.push(file);
      for (const specifier of new Set([
        ...parseSpecifiers(source),
        ...(scanned ?? []),
      ])) {
        const target = resolve(file, specifier);
        if (target === undefined && LOCAL_SOURCE.test(specifier))
          notes.unresolved.push({ from: file, specifier });
        if (target === undefined || target === file) continue;
        importers.set(target, (importers.get(target) ?? new Set()).add(file));
      }
    }),
  );
  for (const list of [notes.oversized, notes.unscanned]) list.sort();
  notes.unresolved.sort(
    (a, b) =>
      a.from.localeCompare(b.from) || a.specifier.localeCompare(b.specifier),
  );
  return { files, importers, barrels, notes };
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
