import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  DEAD_CONTROLS_SCRIPT,
  PAGE_FACTS_SCRIPT,
  uncoveredRequirements,
} from "./steps.ts";

const REQUIREMENTS = [
  "# Requirements",
  "## Functional requirements",
  "- FR-1: Record the day's takings.",
  "## Interface requirements",
  "- IR-1: Today screen",
  "- IR-2: Bills screen",
  "## Open questions",
  "- IR-9 is mentioned here but is not an interface requirement.",
].join("\n");

const design = (requirements: string) =>
  `# Ledger design\n\n## Screens\n\n### Today\n\n- Requirements: ${requirements}\n`;

test("a design that leaves an interface requirement uncovered fails", () => {
  expect(uncoveredRequirements(REQUIREMENTS, design("IR-1"))).toEqual(["IR-2"]);
});

test("a design that names every interface requirement passes", () => {
  expect(uncoveredRequirements(REQUIREMENTS, design("IR-1, IR-2"))).toEqual([]);
});

test("a design made without a requirements document passes", () => {
  expect(uncoveredRequirements(undefined, design("None"))).toEqual([]);
});

test("PAGE_FACTS_SCRIPT resolves inline SVG SVGAnimatedString hrefs via baseVal", () => {
  const svgHref = (baseVal: string) => ({
    baseVal,
    animVal: baseVal,
    toString: () => "[object SVGAnimatedString]",
  });
  const anchors = [
    { href: "http://127.0.0.1:4000/about" },
    { href: svgHref("#/chart") },
    { href: svgHref("/details#top") },
    { href: svgHref("https://other.invalid/out") },
  ];
  const document = {
    body: { innerText: "Hello" },
    documentElement: { scrollWidth: 1280 },
    querySelectorAll: (selector: string) =>
      selector === "a[href]" ? anchors : [],
  };
  const location = new URL("http://127.0.0.1:4000/");
  const evaluate = new Function(
    "document",
    "window",
    "location",
    `return ${PAGE_FACTS_SCRIPT};`,
  ) as (
    doc: typeof document,
    win: { innerWidth: number },
    loc: URL,
  ) => { text: number; overflow: boolean; links: string[] };

  expect(evaluate(document, { innerWidth: 1280 }, location)).toEqual({
    text: 5,
    overflow: false,
    links: ["/about", "/#/chart", "/details#top"],
  });
});

test("DEAD_CONTROLS_SCRIPT reports an actionable fix hint for an orphan screen", () => {
  const document = {
    querySelectorAll: (selector: string) =>
      selector === "[data-screen]" ? [{ dataset: { screen: "home" } }] : [],
    getElementById: () => undefined,
  };
  const evaluate = new Function("document", `return ${DEAD_CONTROLS_SCRIPT};`);

  expect(evaluate(document)).toEqual([
    "screen home has no #/home link to reach it (add <a href='#/home'> in nav or another screen, or remove the orphan [data-screen])",
  ]);
});

test("check-app skips bun run build when CHECK_APP_SKIP_BUILD=1", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "check-app-skip-build-"));
  const script = join(import.meta.dir, "check-app.ts");
  const startServer =
    'Bun.serve({ port: Number(process.env.PORT), fetch: () => new Response("ok") })';
  await writeFile(
    join(workspace, "package.json"),
    JSON.stringify({
      name: "skip-build-fixture",
      scripts: {
        build: "exit 1",
        start: `bun -e '${startServer}'`,
      },
    }),
  );
  const run = async (env: Record<string, string>) => {
    const child = Bun.spawn(["bun", script], {
      cwd: workspace,
      env: { ...process.env, HOME: workspace, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = await new Response(child.stdout).text();
    const code = await child.exited;
    return { code, stdout };
  };
  try {
    const withoutSkip = await run({ CHECK_APP_SKIP_BUILD: "" });
    expect(withoutSkip.code).toBe(1);
    expect(withoutSkip.stdout).toContain("✗ bun run build passes");
    expect(withoutSkip.stdout).toContain(
      "- bun run start answers on PORT within 15 s (not reached)",
    );

    const withSkip = await run({ CHECK_APP_SKIP_BUILD: "1" });
    expect(withSkip.code).toBe(1);
    expect(withSkip.stdout).toContain("✓ bun run build passes");
    expect(withSkip.stdout).toContain(
      "✓ bun run start answers on PORT within 15 s",
    );
    expect(withSkip.stdout).toContain("✗ the headless browser is installed");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

async function findHeadlessChrome(): Promise<string | undefined> {
  const candidates = [
    {
      cwd: join(homedir(), "browsers"),
      pattern: "chrome-headless-shell-*/chrome-headless-shell",
    },
    {
      cwd: join(homedir(), ".cache", "puppeteer", "chrome-headless-shell"),
      pattern: "*/chrome-headless-shell-*/chrome-headless-shell",
    },
  ];
  for (const { cwd, pattern } of candidates) {
    try {
      const [found] = await Array.fromAsync(
        new Bun.Glob(pattern).scan({ cwd, absolute: true }),
      );
      if (found) return found;
    } catch {
      // Directory absent on machines without that cache.
    }
  }
  return undefined;
}

test("check-app settles a multi-route static mockup quickly in headless Chrome", async () => {
  const chrome = await findHeadlessChrome();
  if (!chrome) return;

  const workspace = await mkdtemp(join(tmpdir(), "check-app-static-settle-"));
  const mockupDir = join(workspace, "mockup");
  const script = join(import.meta.dir, "check-app.ts");
  try {
    await mkdir(mockupDir, { recursive: true });
    await symlink(dirname(dirname(chrome)), join(workspace, "browsers"));
    await writeFile(
      join(workspace, "DESIGN.md"),
      "# Fixture\n\n## Screens\n\n### Home\n\n### Settings\n",
    );
    await writeFile(
      join(mockupDir, "index.html"),
      [
        "<!doctype html>",
        '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
        "<style>:root{--primary:#1d4ed8;--font-sans:system-ui,sans-serif}body{margin:0;font-family:var(--font-sans)}nav{display:flex;gap:12px;padding:12px}main{padding:12px}</style>",
        "</head><body>",
        '<nav><a href="#/home">Home</a><a href="#/settings">Settings</a></nav>',
        '<main><section data-screen="home"><h1>Home</h1><p>Welcome home.</p></section>',
        '<section data-screen="settings"><h2>Settings</h2><p>Preferences.</p></section></main>',
        "</body></html>",
      ].join("\n"),
    );

    const startedAt = Date.now();
    const child = Bun.spawn(["bun", script, mockupDir], {
      cwd: workspace,
      env: { ...process.env, HOME: workspace },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = await new Response(child.stdout).text();
    const code = await child.exited;
    const elapsedMs = Date.now() - startedAt;

    expect(code).toBe(0);
    expect(stdout).toContain("✓ every page shows text");
    // 3 routes (/, /#/home, /#/settings) x 2 viewports = 6 visits; 1500ms settle would take >9s.
    expect(elapsedMs).toBeLessThan(7_500);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
