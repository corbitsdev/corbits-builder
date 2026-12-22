import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STARTERS } from "./contract.ts";
import inputs, { MAX_FILE_BYTES } from "./workspace-map.ts";

const STYLES = join(".builder", "tokens.css");
const STYLES_FIXTURE = `/* :root { --background: #111111; } */
:root { --background: #ffffff; --font-sans: "Red Hat  Display",\n  sans-serif; }
.dark { --background: #000000; }
.card { --background: #333333; }
`;

const folder = (name: keyof typeof STARTERS) =>
  join(import.meta.dir, "..", STARTERS[name].folder);
const scratch = await fs.mkdtemp(join(tmpdir(), "coder-workspace-map-"));
afterAll(() => fs.rm(scratch, { recursive: true, force: true }));

type Setting = Parameters<typeof inputs>[1];
const MANAGED: Setting = {
  values: {},
  worksInPlace: false,
  isolation: "sandbox",
};

async function requireMap(dir: string, setting = MANAGED): Promise<string> {
  const map = (await inputs(dir, setting))["workspace-map.md"];
  if (map === undefined) throw new Error("expected workspace-map.md");
  return map;
}

test("starters map files, package scripts, and dependencies, while empty or missing workspaces produce no map", async () => {
  const webMap = await requireMap(folder("web-app"));
  for (const s of [
    "AGENTS.md",
    "### package.json",
    "### client/package.json",
    "### server/package.json",
    "- dev: vite",
    "react-router",
    "hono",
  ])
    expect(webMap).toContain(s);

  const bareMap = await requireMap(folder("bare"));
  expect(bareMap).toContain("src/index.ts");
  expect(bareMap).toContain("### package.json");
  expect(bareMap).not.toContain("### client/package.json");

  const empty = join(scratch, "empty");
  await fs.mkdir(empty);
  expect(await inputs(empty, MANAGED)).toEqual({});
  expect(await inputs(join(scratch, "missing"), MANAGED)).toEqual({});
});

test("excluded directories, secrets, and malformed manifests are filtered while tokens and escaped scripts are included", async () => {
  const ws = join(scratch, "filtered");
  for (const dir of [
    "client/node_modules/react",
    "client/src",
    "server",
    "dist",
    ".git",
    ".builder",
    ".skills",
    "builder-documents/design",
  ])
    await fs.mkdir(join(ws, dir), { recursive: true });
  await Promise.all([
    fs.writeFile(join(ws, "client/node_modules/react/x.js"), ""),
    fs.writeFile(join(ws, "dist/index.js"), ""),
    fs.writeFile(join(ws, ".git/HEAD"), ""),
    fs.writeFile(join(ws, ".skills/SKILL.md"), ""),
    fs.writeFile(
      join(ws, "builder-documents/design/tokens.css"),
      ":root { --theirs: #fff; }",
    ),
    fs.writeFile(join(ws, ".env"), "SECRET=1"),
    fs.writeFile(join(ws, ".env.example"), "SECRET="),
    fs.writeFile(join(ws, "cert.pem"), "PRIVATE"),
    fs.writeFile(join(ws, STYLES), STYLES_FIXTURE),
    fs.writeFile(
      join(ws, "client/src/theme.css"),
      ":root { --accent: #0ea5e9; }\n",
    ),
    fs.writeFile(
      join(ws, "package.json"),
      JSON.stringify({
        scripts: {
          run: 'node "my  app.js"',
          multi: "echo a\necho b",
        },
        dependencies: { zod: "4", hono: "4" },
      }),
    ),
    fs.writeFile(join(ws, "client/package.json"), "{bad json"),
    fs.writeFile(join(ws, "server/package.json"), '{"scripts": 123}'),
  ]);
  const lines = (
    await requireMap(ws, { ...MANAGED, worksInPlace: true })
  ).split("\n");
  for (const kept of [
    ".env.example",
    '- run: node "my  app.js"',
    '- multi: "echo a\\necho b"',
    "Dependencies: hono, zod",
    "## Tokens in :root (.builder/tokens.css)",
    "--background: #ffffff;",
    '--font-sans: "Red Hat  Display", sans-serif;',
    "## Tokens in .dark (.builder/tokens.css)",
    "--background: #000000;",
    "## Tokens in :root (client/src/theme.css)",
    "--accent: #0ea5e9;",
  ])
    expect(lines).toContain(kept);
  for (const dropped of [
    ".env",
    "cert.pem",
    "client/node_modules/react/x.js",
    "dist/index.js",
    ".git/HEAD",
    ".skills/SKILL.md",
    "builder-documents/design/tokens.css",
    "--theirs: #fff;",
    "### client/package.json",
    "### server/package.json",
  ])
    expect(lines).not.toContain(dropped);
  expect((await requireMap(ws)).split("\n")).toContain(
    "builder-documents/design/tokens.css",
  );
});

test("symlinks, ENOTDIR, and oversized files are handled safely", async () => {
  const root = join(scratch, "safety");
  const outside = join(root, "outside");
  await fs.mkdir(outside, { recursive: true });
  await Promise.all([
    fs.writeFile(join(outside, "secret.txt"), "top-secret"),
    fs.writeFile(join(outside, "styles.css"), ":root { --leak: #ff0000; }"),
    fs.writeFile(join(outside, "package.json"), '{"scripts":{"leak":"x"}}'),
  ]);

  const linkWs = join(root, "links");
  await fs.mkdir(join(linkWs, ".builder"), { recursive: true });
  await Promise.all([
    fs.symlink(join(outside, "secret.txt"), join(linkWs, "linked.txt")),
    fs.symlink(outside, join(linkWs, "linked-dir")),
    fs.symlink(
      join(outside, "styles.css"),
      join(linkWs, ".builder/tokens.css"),
    ),
    fs.symlink(join(outside, "package.json"), join(linkWs, "package.json")),
  ]);
  expect(await inputs(linkWs, MANAGED)).toEqual({});

  const boundedWs = join(root, "bounded");
  await fs.mkdir(join(boundedWs, "src"), { recursive: true });
  await fs.writeFile(join(boundedWs, "client"), "not a directory");
  await fs.writeFile(
    join(boundedWs, "src/index.css"),
    `:root { --huge: #fff; }\n${"a".repeat(MAX_FILE_BYTES + 16)}`,
  );
  const boundedMap = await requireMap(boundedWs);
  expect(boundedMap).toContain("src/index.css");
  expect(boundedMap).not.toContain("--huge");
});

test("a folder of the person's maps its guides, and its git and Builder's folders as its mode enforces them", async () => {
  const ws = join(scratch, "persons");
  await fs.mkdir(ws);
  const sandboxed: Setting = { ...MANAGED, worksInPlace: true };
  const unrestricted: Setting = { ...sandboxed, isolation: "none" };

  const emptyMap = await requireMap(ws, sandboxed);
  expect(emptyMap).toContain("## Builder's folders");
  expect(emptyMap).not.toContain("## Git");
  expect(emptyMap).not.toContain("## Read first");

  await fs.mkdir(join(ws, ".git"));
  await Promise.all([
    fs.writeFile(join(ws, "README.md"), "# App\n"),
    fs.writeFile(join(ws, "CONTRIBUTING.md"), "Be kind.\n"),
  ]);
  const map = await requireMap(ws, sandboxed);
  const guides = map.slice(map.indexOf("## Read first"), map.indexOf("## Git"));
  expect(guides).toContain("- CONTRIBUTING.md");
  expect(guides).toContain("- README.md");
  expect(guides).not.toContain("AGENTS.md");
  expect(map).toContain("`.git` cannot be changed");
  expect(map).toContain("git tracks; it cannot be changed");
  expect(map).toContain("## Native tools");

  const open = await requireMap(ws, unrestricted);
  expect(open).toContain("Never change `.git`");
  expect(open).toContain("git tracks; never change it");
  expect(open).not.toContain("cannot be changed");
  expect(open).not.toContain("## Native tools");
});
