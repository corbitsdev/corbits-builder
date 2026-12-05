import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  findHiddenMobileTables,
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

test("findHiddenMobileTables skips still-visible tables, requires two cells per row, and keeps columns past three", () => {
  const multiCol = [
    {
      index: 0,
      label: "table.orders",
      rows: [
        ["#101", "acme corp", "shipped", "us-west-2"],
        ["#102", "globex inc", "shipped", "eu-central-1"],
      ],
    },
    {
      index: 1,
      label: "table.handoffs",
      rows: [
        ["shift a", "on-call lead"],
        ["shift b", "backup lead"],
      ],
    },
  ];
  expect(
    findHiddenMobileTables(multiCol, "filter: shipped pending", [0]).map(
      (t) => t.label,
    ),
  ).toEqual(["table.handoffs"]);
  expect(
    findHiddenMobileTables(
      [multiCol[0]!],
      "acme corp us-west-2 globex inc eu-central-1",
    ),
  ).toEqual([]);
  expect(
    findHiddenMobileTables(
      [{ index: 0, label: "table.single", rows: [["summary item"]] }],
      "summary item",
    ),
  ).toEqual([]);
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

      const [
        wideElement,
        wideTable,
        clippedSelect,
        clippedInput,
        fittingSelect,
        filledInputAndTextarea,
        scriptedButton,
        hiddenTable,
        replacedTable,
      ] = await Promise.all([
        runFixture(
          "wide-element",
          mockupHtml(
            '<section data-screen="home"><h1>Wide</h1><div class="wide-banner" style="width:520px">Oversized table row</div></section>',
          ),
        ),
        runFixture(
          "wide-table",
          mockupHtml(
            '<section data-screen="home"><h1>Wide table</h1><table class="wide-table" style="min-width:520px"><tbody><tr><td>Acme Corp</td><td>Active</td><td>Region West</td></tr></tbody></table></section>',
          ),
        ),
        runFixture(
          "clipped-select",
          mockupHtml(
            '<section data-screen="home"><h1>Filters</h1><select class="filter-status" style="width:82px;padding:6px 10px;font-size:16px"><option selected>All statuses</option><option>Active</option></select></section>',
          ),
        ),
        runFixture(
          "clipped-input",
          mockupHtml(
            '<section data-screen="home"><h1>Search</h1><input type="text" placeholder="Search by title, service, owner, summary" style="width:110px;padding:6px 8px;font-size:16px"></section>',
          ),
        ),
        runFixture(
          "fitting-select",
          mockupHtml(
            '<section data-screen="home"><h1>Filters</h1><select class="filter-status" style="width:200px;padding:6px 10px;font-size:16px"><option selected>All statuses</option><option>Active</option></select></section>',
          ),
        ),
        runFixture(
          "filled-input-textarea",
          mockupHtml(
            '<section data-screen="home"><h1>Form</h1><input type="text" value="Ok" placeholder="Very long placeholder that would overflow a narrow field" style="width:120px;padding:6px 8px"><textarea placeholder="Very long wrapping placeholder text inside a narrow textarea box" style="width:120px;padding:6px 8px"></textarea></section>',
          ),
        ),
        runFixture(
          "scripted-button",
          mockupHtml(
            '<section data-screen="home"><h1>Counter</h1><button id="inc" type="button">Count</button></section>',
          ),
        ),
        runFixture(
          "hidden-table",
          mockupHtml(
            '<section data-screen="home"><h1>Orders</h1><div class="table-scroll"><table class="orders-table"><thead><tr><th>Client</th><th>Total</th></tr></thead><tbody><tr><td>Acme Corp</td><td>$1,200</td></tr><tr><td>Globex Inc</td><td>$940</td></tr></tbody></table></div></section>',
            "<style>@media (max-width: 640px) { .table-scroll { display: none; } }</style>",
          ),
        ),
        runFixture(
          "replaced-table",
          mockupHtml(
            '<section data-screen="home"><h1>Orders</h1><div class="table-scroll"><table class="orders-table"><thead><tr><th>Client</th><th>Total</th></tr></thead><tbody><tr><td>Acme<br>Corp</td><td>$1,200</td></tr><tr><td>Globex Inc</td><td>$940</td></tr></tbody></table></div><div class="mobile-cards"><article><h3>Acme<br>Corp</h3><p>$1,200</p></article><article><h3>Globex Inc</h3><p>$940</p></article></div></section>',
            "<style>.mobile-cards { display: none; } @media (max-width: 640px) { .table-scroll { display: none; } .mobile-cards { display: block; } }</style>",
          ),
        ),
      ]);

      expect(wideElement.code).toBe(1);
      expect(wideElement.stdout).toContain("✗ no page scrolls sideways");
      expect(wideElement.stdout).toContain("div.wide-banner");
      expect(wideElement.stdout).toContain("520px");

      expect(wideTable.code).toBe(1);
      expect(wideTable.stdout).toContain("✗ no page scrolls sideways");
      expect(wideTable.stdout).toContain("table.wide-table");

      expect(clippedSelect.code).toBe(1);
      expect(clippedSelect.stdout).toContain(
        "✗ controls and headings fit inside the 390px phone screen",
      );
      expect(clippedSelect.stdout).toContain("select.filter-status");
      expect(clippedSelect.stdout).toContain("All statuses");

      expect(clippedInput.code).toBe(1);
      expect(clippedInput.stdout).toContain(
        "✗ controls and headings fit inside the 390px phone screen",
      );
      expect(clippedInput.stdout).toContain(
        "Search by title, service, owner, summary",
      );

      expect(fittingSelect.code).toBe(0);
      expect(fittingSelect.stdout).toContain(
        "✓ controls and headings fit inside the 390px phone screen",
      );

      expect(filledInputAndTextarea.code).toBe(0);
      expect(filledInputAndTextarea.stdout).toContain(
        "✓ controls and headings fit inside the 390px phone screen",
      );

      expect(scriptedButton.code).toBe(0);
      expect(scriptedButton.stdout).toContain("✓ every link reaches a screen");

      expect(hiddenTable.code).toBe(1);
      expect(hiddenTable.stdout).toContain(
        "✗ desktop tables stay visible or have a mobile replacement on 390px screens",
      );
      expect(hiddenTable.stdout).toContain("table.orders-table");

      expect(replacedTable.code).toBe(0);
      expect(replacedTable.stdout).toContain(
        "✓ desktop tables stay visible or have a mobile replacement on 390px screens",
      );
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  },
  60_000,
);
