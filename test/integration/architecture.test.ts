import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { type } from "arktype";
import manifest from "../../vendor/interchange.manifest.json";
import packageJson from "../../package.json";

// Builder's own packages are all workspaces, so each import of one must resolve to that workspace.
const BUILDER_SCOPE = "@corbits-builder/";
// Scopes whose packages live in this repository or are pinned by it, so an import of one must be
// a declared dependency of the importing package.
const CHECKED_SCOPES = /^@(corbits-builder|corbits|intx)\//;
const DEPENDENCIES = type("Record<string, string>");
const PackageManifest = type({
  name: "string",
  "dependencies?": DEPENDENCIES,
  "devDependencies?": DEPENDENCIES,
});
type PackageManifest = typeof PackageManifest.infer;
const IMPORT = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"'\n]+)["']/g;
const SOURCE_DIRECTORIES = [
  "apps",
  "packages",
  "plugins",
  "workflows",
  "test",
  "scripts",
];
const root = resolve(import.meta.dir, "../..");
// Each workspace's manifest by its directory, the root package's included.
const WORKSPACES = new Map<string, PackageManifest>([
  [root, PackageManifest.assert(packageJson)],
]);
for (const pattern of type("string[]").assert(packageJson.workspaces))
  for (const path of new Bun.Glob(`${pattern}/package.json`).scanSync({
    cwd: root,
  }))
    WORKSPACES.set(
      resolve(root, dirname(path)),
      PackageManifest.assert(await Bun.file(resolve(root, path)).json()),
    );

async function sources(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries
      .filter((entry) => !["node_modules", "dist"].includes(entry.name))
      .map(async (entry) => {
        const path = resolve(directory, entry.name);
        return entry.isDirectory()
          ? sources(path)
          : /\.[cm]?[jt]sx?$/.test(path)
            ? [path]
            : [];
      }),
  );
  return nested.flat();
}

function ownerDirectory(path: string): string {
  let directory = dirname(path);
  while (!WORKSPACES.has(directory)) directory = dirname(directory);
  return directory;
}

function owner(path: string): PackageManifest {
  return WORKSPACES.get(ownerDirectory(path))!;
}

// A package nested in a workspace that is no workspace itself, such as a starter app or a test
// fixture plugin, is a template whose dependencies are installed where it is copied to.
function inTemplate(path: string): boolean {
  let directory = dirname(path);
  while (!existsSync(resolve(directory, "package.json")))
    directory = dirname(directory);
  return directory !== ownerDirectory(path);
}

function problemOf(path: string, specifier: string): string | undefined {
  const consumer = owner(path);
  if (specifier.startsWith(".")) {
    if (owner(resolve(dirname(path), specifier)).name === consumer.name)
      return undefined;
    return "reaches into another package";
  }
  const name = specifier.split("/").slice(0, 2).join("/");
  if (!CHECKED_SCOPES.test(name) || inTemplate(path)) return undefined;
  const declared = {
    ...consumer.dependencies,
    ...consumer.devDependencies,
  }[name];
  if (declared === undefined) return "is not a declared dependency";
  if (!name.startsWith(BUILDER_SCOPE)) return undefined;
  if (declared !== "workspace:*") return "is not declared as workspace:*";
  if (owner(Bun.resolveSync(specifier, dirname(path))).name !== name)
    return "resolves outside its workspace";
  return undefined;
}

test("code imports Interchange by package name, and the interface never imports the server", async () => {
  for (const directory of ["apps", "packages", "workflows"]) {
    for (const path of await sources(resolve(root, directory))) {
      const content = await readFile(path, "utf8");
      expect(content).not.toMatch(
        /(?:from\s*|import\s*\(|require\s*\()\s*["'][^"']*vendor\/interchange/,
      );
      if (path.includes("/apps/web/"))
        expect(content).not.toMatch(
          /(?:from\s*|import\s*\()\s*["'](?:postgres|drizzle-orm|@corbits-builder\/hub(?:\/|["'])|[^"']*apps\/hub)/,
        );
    }
  }
});

test("the vendored revision matches its manifest", async () => {
  expect(
    (await readFile(resolve(root, "vendor/VENDORED_REVISION"), "utf8")).trim(),
  ).toBe(manifest.revision);
});

test("workspace imports use declared package exports and local dependencies", async () => {
  const violations: string[] = [];
  for (const directory of SOURCE_DIRECTORIES) {
    for (const path of await sources(resolve(root, directory))) {
      for (const match of (await readFile(path, "utf8")).matchAll(IMPORT)) {
        const problem = problemOf(path, match[1]!);
        if (problem !== undefined)
          violations.push(`${relative(root, path)}: ${match[1]} ${problem}`);
      }
    }
  }
  expect(violations).toEqual([]);
});
