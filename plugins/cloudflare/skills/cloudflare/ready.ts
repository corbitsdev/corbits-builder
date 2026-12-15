import { gzipSync } from "node:zlib";
import { readdir, stat } from "node:fs/promises";
import { join, normalize } from "node:path";

const app = Bun.argv[2];
if (!app) {
  console.error("usage: bun ready.ts <app folder>");
  process.exit(2);
}

const MODULE_GZIP_BYTES = 3 * 1024 * 1024;
const TEMPORARY_FILES = 1000;
const TEMPORARY_FILE_BYTES = 5 * 1024 * 1024;
// Code that only runs under Bun or as a process of its own, which Workers cannot run.
const NOT_ON_WORKERS: [RegExp, string][] = [
  [
    /\bfrom\s*["']bun(:[\w-]+)?["']|\brequire\(\s*["']bun(:[\w-]+)?["']\s*\)/,
    "imports Bun's own modules",
  ],
  [
    /\bBun\.(serve|file|write|spawn|spawnSync|sql|SQL|password|\$)\b/,
    "uses Bun's own APIs (Bun.serve, Bun.file and the like)",
  ],
  [
    /["'](node:)?(child_process|cluster|worker_threads|sqlite|repl|inspector|v8)["']/,
    "imports a Node module Workers do not have",
  ],
  [/\bbetter-sqlite3\b|\bpg-native\b/, "bundles a native database driver"],
];

const problems: string[] = [];
const notes: string[] = [];
const inside = (path: unknown): path is string =>
  typeof path === "string" &&
  path !== "" &&
  !normalize(path).startsWith("..") &&
  !path.startsWith("/");
const overlaps = (one: string, other: string) => {
  const [a, b] = [normalize(one), normalize(other)];
  if (a === b) return true;
  if (a.startsWith(`${b}/`)) return true;
  return b.startsWith(`${a}/`);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const configFile = Bun.file(join(app, "wrangler.jsonc"));
if (!(await configFile.exists())) {
  console.log(
    "NOT READY: the app has no wrangler.jsonc, so it is not made for Workers. The Workers skill packs say how.",
  );
  process.exit(1);
}
let parsedConfig: unknown;
try {
  parsedConfig = Bun.JSONC.parse(await configFile.text());
} catch (error) {
  console.log(
    `NOT READY: wrangler.jsonc does not parse: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
if (!isRecord(parsedConfig)) {
  console.log("NOT READY: wrangler.jsonc must be a JSON object");
  process.exit(1);
}
const {
  name,
  main,
  compatibility_date,
  compatibility_flags,
  assets,
  d1_databases,
} = parsedConfig;
if (
  typeof name !== "string" ||
  !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)
)
  problems.push(
    "name is not lowercase letters, digits and dashes of at most 63 characters",
  );
if (!inside(main) || !/\.m?js$/.test(main))
  problems.push(
    "main does not name the built worker module, a .js file inside the app",
  );
if (
  typeof compatibility_date !== "string" ||
  !/^\d{4}-\d{2}-\d{2}$/.test(compatibility_date)
)
  problems.push("compatibility_date is not a date such as 2026-11-01");
// Without nodejs_compat the worker has no process.env, where the app reads its settings.
if (
  !Array.isArray(compatibility_flags) ||
  !compatibility_flags.includes("nodejs_compat")
)
  problems.push("compatibility_flags does not hold nodejs_compat");

const assetsFolder = isRecord(assets) ? assets["directory"] : undefined;
if (assets !== undefined && !inside(assetsFolder))
  problems.push(
    "assets.directory does not name the built client's folder inside the app",
  );
const databases = d1_databases ?? [];
const firstDatabase = Array.isArray(databases) ? databases[0] : undefined;
const database = isRecord(firstDatabase) ? firstDatabase : undefined;
if (!Array.isArray(databases) || databases.length > 1)
  problems.push("d1_databases is not a list of at most one database");
else if (
  firstDatabase !== undefined &&
  (database === undefined || typeof database["binding"] !== "string")
)
  problems.push("d1_databases[0] has no binding such as DB");
const migrations =
  database === undefined
    ? undefined
    : (database["migrations_dir"] ?? "migrations");

// Cloudflare serves the whole assets folder publicly, so the worker and its migrations stay out of it.
if (inside(assetsFolder) && inside(main) && overlaps(main, assetsFolder))
  problems.push("main lies inside assets.directory, which anyone can read");
if (
  inside(assetsFolder) &&
  inside(migrations) &&
  overlaps(migrations, assetsFolder)
)
  problems.push(
    "the database's migrations lie inside assets.directory, which anyone can read",
  );
if (
  migrations !== undefined &&
  (!inside(migrations) || !(await exists(join(app, migrations))))
) {
  const label =
    typeof migrations === "string" ? migrations : JSON.stringify(migrations);
  problems.push(`the database's migrations folder ${label} is missing`);
}

if (inside(main)) {
  const module = Bun.file(join(app, main));
  if (!(await module.exists()))
    problems.push(`${main} is not built yet: run the build first`);
  else {
    const code = await module.text();
    for (const [pattern, says] of NOT_ON_WORKERS)
      if (pattern.test(code))
        problems.push(
          `${main} ${says}: it is built for a server, not for Workers`,
        );
    if (!/export\s+default\b|export\s*\{[^}]*\bas\s+default\b/.test(code))
      problems.push(`${main} has no default export, the handler Workers call`);
    const gzipped = gzipSync(Buffer.from(code)).length;
    if (gzipped > MODULE_GZIP_BYTES)
      problems.push(
        `${main} is ${String(Math.ceil(gzipped / 1024))} KB gzipped, over Cloudflare's 3 MB`,
      );
  }
}

if (inside(assetsFolder)) {
  const folder = join(app, assetsFolder);
  if (!(await exists(folder)))
    problems.push(`${assetsFolder} is not built yet: run the build first`);
  else {
    const files = (
      await readdir(folder, { recursive: true, withFileTypes: true })
    ).filter((entry) => entry.isFile() && !entry.name.endsWith(".map"));
    if (!files.some((entry) => entry.name === "index.html"))
      notes.push(`${assetsFolder} has no index.html`);
    if (files.length > TEMPORARY_FILES)
      notes.push(
        `${String(files.length)} client files: a temporary account takes at most 1,000`,
      );
    for (const entry of files)
      if (
        (await stat(join(entry.parentPath, entry.name))).size >
        TEMPORARY_FILE_BYTES
      )
        notes.push(
          `${join(entry.parentPath, entry.name).slice(folder.length + 1)} is over 5 MB, more than a temporary account takes`,
        );
  }
}

async function exists(path: string) {
  return stat(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
}

for (const note of notes) console.log(`note: ${note}`);
if (problems.length > 0) {
  console.log(
    `NOT READY for Workers:\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
  );
  process.exit(1);
}
console.log(
  `READY for Workers: ${String(name)}, ${String(main)}${inside(assetsFolder) ? `, client in ${assetsFolder}` : ""}${database ? ", one D1 database" : ""}`,
);
