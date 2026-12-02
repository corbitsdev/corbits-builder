import { afterAll, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STARTERS } from "./contract.ts";
import inputs, { MAX_DIRS, MAX_FILE_BYTES } from "./workspace-map.ts";

const STYLES = join(".builder", "designs", "styles.css");
const STYLES_FIXTURE = `/* :root { --background: #111111; } */
:root { --background: #ffffff; --font-sans: "Red Hat  Display",\n  sans-serif; }
.dark { --background: #000000; }
.card { --background: #333333; }
`;

const folder = (name: keyof typeof STARTERS) =>
  join(import.meta.dir, "..", STARTERS[name].folder);
const scratch = await fs.mkdtemp(join(tmpdir(), "coder-workspace-map-"));
afterAll(() => fs.rm(scratch, { recursive: true, force: true }));

async function requireMap(dir: string): Promise<string> {
  const map = (await inputs(dir))["workspace-map.md"];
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
  expect(await inputs(empty)).toEqual({});
  expect(await inputs(join(scratch, "missing"))).toEqual({});
});

test("excluded directories, secrets, and malformed manifests are filtered while tokens and escaped scripts are included", async () => {
  const ws = join(scratch, "filtered");
  for (const dir of [
    "client/node_modules/react",
    "client/src",
    "server",
    "dist",
    ".git",
    ".builder/designs",
  ])
    await fs.mkdir(join(ws, dir), { recursive: true });
  await Promise.all([
    fs.writeFile(join(ws, "client/node_modules/react/x.js"), ""),
    fs.writeFile(join(ws, "dist/index.js"), ""),
    fs.writeFile(join(ws, ".git/HEAD"), ""),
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
  const lines = (await requireMap(ws)).split("\n");
  for (const kept of [
    ".env.example",
    '- run: node "my  app.js"',
    '- multi: "echo a\\necho b"',
    "Dependencies: hono, zod",
    "## Tokens in :root (.builder/designs/styles.css)",
    "--background: #ffffff;",
    '--font-sans: "Red Hat  Display", sans-serif;',
    "## Tokens in .dark (.builder/designs/styles.css)",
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
    "### client/package.json",
    "### server/package.json",
  ])
    expect(lines).not.toContain(dropped);
});

test("symlinks, pipes, ENOTDIR, oversized files, huge trees, and swapped files are handled safely", async () => {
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
    fs.symlink(outside, join(linkWs, ".builder/designs")),
    fs.symlink(join(outside, "package.json"), join(linkWs, "package.json")),
  ]);
  expect(await inputs(linkWs)).toEqual({});

  const boundedWs = join(root, "bounded");
  await fs.mkdir(join(boundedWs, ".builder/designs"), { recursive: true });
  await fs.mkdir(join(boundedWs, "src"), { recursive: true });
  await fs.writeFile(join(boundedWs, "client"), "not a directory");
  expect(Bun.spawnSync(["mkfifo", join(boundedWs, STYLES)]).exitCode).toBe(0);
  await fs.writeFile(
    join(boundedWs, "src/index.css"),
    `:root { --huge: #fff; }\n${"a".repeat(MAX_FILE_BYTES + 16)}`,
  );
  for (let i = 0; i <= MAX_DIRS; i += 1)
    await fs.mkdir(join(boundedWs, `d-${i}`));
  const boundedMap = await requireMap(boundedWs);
  expect(boundedMap).toContain("... (truncated)");
  expect(boundedMap).not.toContain("--huge");

  const swapWs = join(root, "swap");
  await fs.mkdir(join(swapWs, ".builder/designs"), { recursive: true });
  await fs.writeFile(join(swapWs, STYLES), STYLES_FIXTURE);
  let swapped = false;
  const realOpen = fs.open;
  const swap = spyOn(fs, "open").mockImplementation(async (path, flags) => {
    const file = await realOpen(path, flags);
    if (!swapped && String(path) === join(swapWs, STYLES)) {
      swapped = true;
      await fs.rename(join(swapWs, STYLES), join(swapWs, "moved.css"));
      await fs.writeFile(join(swapWs, STYLES), ":root { --swapped: red; }");
    }
    return file;
  });
  try {
    expect(await inputs(swapWs)).toEqual({});
    expect(swapped).toBe(true);
  } finally {
    swap.mockRestore();
  }
});
