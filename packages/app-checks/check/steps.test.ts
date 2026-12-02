import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
