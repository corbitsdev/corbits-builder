import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
import {
  declaredProduction,
  declaredRun,
  starterValues,
} from "@corbits-builder/plugin";
import { CATALOG } from "../plugins/catalog.ts";
import {
  projectAppRepository,
  readAppRepository,
  saveAppFolder,
  seedStarter,
} from "./app-repository.ts";

const author = { name: "Builder", email: "builder@example.com" };
const encoder = new TextEncoder();
const tree = (files: Record<string, string | Uint8Array>) =>
  new Map(
    Object.entries(files).map(([path, content]) => [
      path,
      typeof content === "string" ? encoder.encode(content) : content,
    ]),
  );

async function withDataDir(run: (dataDir: string) => Promise<void>) {
  const dataDir = await mkdtemp(join(tmpdir(), "sb-app-repository-"));
  try {
    await run(dataDir);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("a project's saved app reads as the app a snapshot would file, once it holds one", () =>
  withDataDir(async (dataDir) => {
    expect(await readAppRepository(dataDir, "p1")).toBeUndefined();
    const repository = await projectAppRepository(dataDir, "p1");
    const genesis = await repository.commit(
      tree({ ".gitignore": "node_modules/\n" }),
      "Start",
      author,
    );
    const atGenesis = await readAppRepository(dataDir, "p1");
    expect(atGenesis?.commit).toBe(genesis.version);
    expect(atGenesis?.app).toBeUndefined();

    const head = await repository.commit(
      tree({
        ".gitignore": "node_modules/\n",
        "package.json": "{}",
        "src/main.tsx": "export {};\n",
        "public/logo.png": new Uint8Array([0x89, 0x50, 0xff, 0xfe]),
        "node_modules/react/index.js": "module.exports = {};\n",
        "server/.env.local": "SECRET=1\n",
      }),
      "Edit",
      author,
    );
    const saved = await readAppRepository(dataDir, "p1");
    expect(saved?.commit).toBe(head.version);
    expect(Object.keys(saved!.app!.bundle.files).sort()).toEqual([
      ".gitignore",
      "package.json",
      "src/main.tsx",
    ]);
    expect(saved!.app!.bundle.binary).toEqual({
      "public/logo.png": "iVD//g==",
    });
    expect(JSON.parse(saved!.app!.content)).toEqual(saved!.app!.bundle);
  }));

test("saving a folder adds a version only when its files change, and only once the project holds an app", () =>
  withDataDir(async (dataDir) => {
    const save = () =>
      saveAppFolder(dataDir, {
        projectId: "p1",
        folder: "docs",
        files: { "README.md": "# App\n" },
      });
    expect(await save()).toBeUndefined();
    const repository = await projectAppRepository(dataDir, "p1");
    await repository.commit(
      tree({ "package.json": "{}", "src/main.ts": "export {};\n" }),
      "Start",
      author,
    );
    const first = await save();
    expect(first).toBeDefined();
    expect(await save()).toBe(first);
    const main = await repository.read();
    expect(new TextDecoder().decode(main!.files.get("docs/README.md"))).toBe(
      "# App\n",
    );
  }));

test("a first build's starter is committed onto main, and code already there is left alone", () =>
  withDataDir(async (dataDir) => {
    const starter = CATALOG.appStarters.get("web-app")!;
    const fresh = await projectAppRepository(dataDir, "fresh");
    await seedStarter(fresh, { name: "web-app", files: starter.files });
    const seeded = [...(await fresh.read())!.files.keys()];
    expect(seeded).toEqual(expect.arrayContaining(Object.keys(starter.files)));

    const built = await projectAppRepository(dataDir, "built");
    await built.commit(
      tree({ "package.json": "{}", "main.ts": "export {};\n" }),
      "Start",
      author,
    );
    await seedStarter(built, { name: "web-app", files: starter.files });
    expect([...(await built.read())!.files.keys()].sort()).toEqual([
      "main.ts",
      "package.json",
    ]);
  }));

const started = (name: string) => ({
  name,
  starter: CATALOG.appStarters.get(name)!,
});

test("a project serves a web app by its stack.run, whatever it started from", () => {
  // A first build from the web starter saves the starter's run as the project's stack.run.
  const web = started("web-app");
  expect(starterValues(web)).toMatchObject({
    "stack.starter": "web-app",
    "stack.run": web.starter.run,
  });
  expect(declaredRun(starterValues(web))).toEqual(web.starter.run);
  expect(declaredRun(starterValues(started("bare")))).toBeUndefined();
  expect(declaredRun(starterValues(null))).toBeUndefined();

  // Code that began from no starter serves the app its coder reported.
  const reported = { command: "python3 -m http.server $PORT", port: "PORT" };
  expect(declaredRun({ "stack.run": reported })).toEqual({
    command: "python3 -m http.server $PORT",
    port: "PORT",
    extraPorts: [],
  });
  expect(declaredRun({ "stack.checks": "make test" })).toBeUndefined();
  expect(
    declaredRun({ "stack.run": { command: "make serve" } }),
  ).toBeInstanceOf(type.errors);
});

test("how a project runs in production names no path outside the app and no second command", () => {
  const production = {
    install: "bun install",
    build: "bun run build",
    start: "bun run start",
    port: "PORT",
    data: ["server/data", "uploads"],
  };
  expect(declaredProduction({ "stack.production": production })).toEqual(
    production,
  );
  for (const wrong of [
    { ...production, data: ["/var/lib/app"] },
    { ...production, data: ["../shared"] },
    { ...production, data: ["server/../../etc"] },
    { ...production, data: ["./uploads"] },
    { ...production, data: ["server//data"] },
    { ...production, data: ["up loads"] },
    { ...production, start: "bun run start\nrm -rf data" },
    { ...production, build: "bun run build\r" },
    { ...production, port: "port" },
    { ...production, restart: "always" },
  ])
    expect(declaredProduction({ "stack.production": wrong })).toBeInstanceOf(
      type.errors,
    );
});
