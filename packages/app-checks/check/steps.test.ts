import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  isAllowedFontUrl,
  MAX_MOCKUP_SCRIPT_CHARS,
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

test.each([
  ["https://fonts.googleapis.com/css2?family=Inter:wght@400", true],
  ["https://fonts.gstatic.com/s/inter/v18/font.woff2", true],
  ["http://fonts.googleapis.com/css2?family=Inter", false],
  ["https://cdn.example.com/app.js", false],
  ["http://127.0.0.1:4123/styles.css", false],
  ["data:image/svg+xml,<svg/>", false],
  ["not-a-url", false],
])(
  "isAllowedFontUrl matches only HTTPS Google Fonts origins (%s)",
  (url, allowed) => {
    expect(isAllowedFontUrl(url)).toBe(allowed);
  },
);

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
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "ENOENT")
      )
        throw error;
    }
  }
  return undefined;
}

const HEADLESS_CHROME = await findHeadlessChrome();

test.skipIf(!HEADLESS_CHROME)(
  "check-app settles a multi-route static mockup quickly in headless Chrome",
  async () => {
    const chrome = HEADLESS_CHROME!;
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
  },
);

function mockupHtml(body: string, extraHead = ""): string {
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    "<style>:root{--primary:#1d4ed8;--font-sans:system-ui,sans-serif}body{margin:0;font-family:var(--font-sans)}nav{display:flex;gap:12px;padding:12px}main{padding:12px}</style>",
    extraHead,
    "</head><body>",
    '<nav><a href="#/home">Home</a><svg width="20" height="20" viewBox="0 0 20 20"><a href="#/home"><rect width="20" height="20" fill="#1d4ed8"/></a></svg></nav>',
    `<main>${body}</main>`,
    "</body></html>",
  ].join("\n");
}

test.skipIf(!HEADLESS_CHROME)(
  "check-app guards static mockups against overflow, clipping, script bloat, and orphan screens",
  async () => {
    const chrome = HEADLESS_CHROME!;
    const workspace = await mkdtemp(join(tmpdir(), "check-app-guards-"));
    const script = join(import.meta.dir, "check-app.ts");
    const runFixture = async (name: string, html: string) => {
      const root = join(workspace, name);
      const mockupDir = join(root, "mockup");
      await mkdir(mockupDir, { recursive: true });
      await writeFile(
        join(root, "DESIGN.md"),
        "# Fixture\n\n## Screens\n\n### Home\n",
      );
      await writeFile(join(mockupDir, "index.html"), html);
      const child = Bun.spawn(["bun", script, mockupDir], {
        cwd: root,
        env: { ...process.env, HOME: workspace },
        stdout: "pipe",
        stderr: "ignore",
      });
      const stdout = await new Response(child.stdout).text();
      const code = await child.exited;
      return { code, stdout };
    };

    try {
      await symlink(dirname(dirname(chrome)), join(workspace, "browsers"));

      const [passing, svgOverflow, clippedMobile, scriptBloat, orphanScreen] =
        await Promise.all([
          runFixture(
            "passing",
            mockupHtml(
              '<section data-screen="home"><h1>Home</h1><p>Clean mockup.</p><div style="width:200px;overflow:hidden"><svg width="340" height="40"><rect width="340" height="40"/></svg><div id="clip-toast" role="status">Ok</div><button data-toast="clip-toast" style="width:400px">Wide clipped</button></div></section>',
            ),
          ),
          runFixture(
            "svg-overflow",
            mockupHtml(
              '<section data-screen="home"><h1>Chart</h1><div style="width:200px"><svg width="340" height="40"><rect width="340" height="40"/></svg></div></section>',
            ),
          ),
          runFixture(
            "clipped-mobile",
            mockupHtml(
              '<section data-screen="home"><h1>Actions</h1><div id="saved" role="status">Saved</div><button data-toast="saved" style="margin-left:320px;width:120px">Save</button></section>',
            ),
          ),
          runFixture(
            "script-bloat",
            mockupHtml(
              '<section data-screen="home"><h1>Heavy</h1><p>Too much JS.</p></section>',
              `<script>/* ${"x".repeat(MAX_MOCKUP_SCRIPT_CHARS + 100)} */</script>`,
            ),
          ),
          runFixture(
            "orphan-screen",
            mockupHtml(
              '<section data-screen="home"><h1>Home</h1></section><section data-screen="orphan"><h2>Orphan</h2></section>',
            ),
          ),
        ]);

      expect(passing.code).toBe(0);
      expect(passing.stdout).toContain("✓ SVGs stay inside their containers");

      expect(svgOverflow.code).toBe(1);
      expect(svgOverflow.stdout).toContain(
        "✗ SVGs stay inside their containers",
      );

      expect(clippedMobile.code).toBe(1);
      expect(clippedMobile.stdout).toContain(
        "✗ controls and headings fit inside the 390px phone screen",
      );

      expect(scriptBloat.code).toBe(1);
      expect(scriptBloat.stdout).toContain(
        "✗ mockups stay static HTML and CSS without bloated inline scripts",
      );

      expect(orphanScreen.code).toBe(1);
      expect(orphanScreen.stdout).toContain("✗ every link reaches a screen");
      expect(orphanScreen.stdout).toContain("orphan");
      expect(orphanScreen.stdout).toContain("#/orphan");
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  },
  60_000,
);
