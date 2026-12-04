import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { publishFolder } from "./app-files.ts";
import { readWorkersConfig } from "./config.ts";

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "cloudflare-folder-"));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const WRANGLER = `{
  "name": "app",
  "main": "server/dist/worker.js",
  "compatibility_date": "2026-11-01",
  "compatibility_flags": ["nodejs_compat"],
  "assets": { "directory": "client/dist" },
  "d1_databases": [
    { "binding": "DB", "database_name": "app-data", "migrations_dir": "server/migrations" },
  ],
}`;

// Writes an app holding the folder a release saves, and runs its publish.sh with wrangler stubbed
// by a script that records its arguments, and that finds no database in the account.
async function published(wrangler: string, build: string) {
  const reading = readWorkersConfig(wrangler);
  if (!reading.ok) throw new Error(reading.problems.join("; "));
  const log = join(base, "log");
  const app = join(base, "app");
  const folder = publishFolder({
    version: "v1",
    production: {
      install: 'echo install >>"$LOG"',
      build,
      start: "bun run start",
      port: "PORT",
      data: [],
    },
    config: reading.config,
    migrations: [],
  });
  for (const [path, text] of Object.entries(folder)) {
    const at = join(app, "publish/cloudflare", path);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  writeFileSync(join(app, "wrangler.jsonc"), wrangler);
  const stub = join(base, "wrangler");
  writeFileSync(
    stub,
    '#!/bin/sh\necho "wrangler $*" >>"$LOG"\n[ "$1 $2" != "d1 info" ]\n',
    { mode: 0o755 },
  );
  const ran = Bun.spawn(["sh", join(app, "publish/cloudflare/publish.sh")], {
    cwd: base,
    env: { ...process.env, WRANGLER: stub, LOG: log },
    stdout: "ignore",
    stderr: "ignore",
  });
  const exit = await ran.exited;
  return {
    exit,
    ran: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [],
    app,
  };
}

const BUILD = 'mkdir -p client/dist && echo build >>"$LOG"';

test("publish.sh installs and builds the app in its root, hides source maps, readies the database, then deploys", async () => {
  const { exit, ran, app } = await published(WRANGLER, BUILD);
  expect(exit).toBe(0);
  expect(ran).toEqual([
    "install",
    "build",
    "wrangler d1 info app-data",
    "wrangler d1 create app-data",
    "wrangler d1 migrations apply app-data --remote",
    "wrangler deploy --no-bundle --var NODE_ENV:production",
  ]);
  expect(readFileSync(join(app, "client/dist/.assetsignore"), "utf8")).toBe(
    "*.map\n",
  );
});

test("publish.sh runs no database command for an app without one", async () => {
  const { exit, ran } = await published(
    WRANGLER.replace(/"d1_databases"[^\]]*\],/, ""),
    BUILD,
  );
  expect(exit).toBe(0);
  expect(ran).toEqual([
    "install",
    "build",
    "wrangler deploy --no-bundle --var NODE_ENV:production",
  ]);
});

test("publish.sh stops at a build that fails, before wrangler runs", async () => {
  const { exit, ran } = await published(WRANGLER, "exit 3");
  expect(exit).not.toBe(0);
  expect(ran).toEqual(["install"]);
});

test("publish.sh changes nothing when wrangler.jsonc does not name the database as Builder made it", async () => {
  const { exit, ran } = await published(
    WRANGLER.replace('"database_name": "app-data", ', ""),
    BUILD,
  );
  expect(exit).toBe(2);
  expect(ran).toEqual([]);
});
