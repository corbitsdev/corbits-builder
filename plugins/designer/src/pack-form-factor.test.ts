import { afterAll, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FORM_FACTOR } from "@corbits-builder/schemas/form-factor";
import formFactorProblem, {
  OWN_FORM_FACTORS,
  readFormFactors,
} from "./form-factors.ts";
import { formFactorFiles } from "./skills.ts";

const SKILL = join(import.meta.dir, "../skills/create-form-factor");
const skill = await Bun.file(join(SKILL, "SKILL.md")).text();
const RULES = /```markdown\n([\s\S]*?)```/.exec(skill)?.[1] ?? "";
const PANEL = '[{ "name": "panel", "width": 360, "height": 480 }]';
const FROM = "From the table: menu bar or tray panel.";
const dirs: string[] = [];

afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

/** Runs the script as the coordinator does, on these files under form-factors/. */
async function pack(files: Record<string, string>, uses?: unknown) {
  const workspace = await mkdtemp(join(tmpdir(), "builder-pack-"));
  dirs.push(workspace);
  const installed = join(workspace, ".skills/create-form-factor");
  await cp(SKILL, installed, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    const full = join(workspace, "form-factors", path);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, text);
  }
  const is = Object.keys(files)[0]?.split("/")[0];
  const run = Bun.spawnSync(
    [
      process.execPath,
      join(installed, "pack.ts"),
      JSON.stringify(uses ?? [{ is }]),
    ],
    { cwd: workspace },
  );
  const out = Bun.file(join(workspace, "form-factors/values.json"));
  return {
    refusal: run.exitCode === 0 ? undefined : run.stderr.toString(),
    values: (await out.exists())
      ? ((await out.json()) as Record<string, unknown>)
      : undefined,
  };
}

const panel = (rules = RULES, sizes = PANEL) => ({
  "menu-bar-panel/FORM-FACTOR.md": rules,
  "menu-bar-panel/sizes.json": sizes,
});

/** One surface with one size, whose Size line ends as given. */
const sized = (width: number, height: number, from: string) =>
  panel(
    RULES.replace(
      "360 by 480",
      `${String(width)} by ${String(height)}`,
    ).replace(FROM, from),
    JSON.stringify([{ name: "panel", width, height }]),
  );

test("a part of the outline that is missing, empty or out of order is refused with all there is to fix", async () => {
  for (const [rules, why] of [
    [RULES.replace(/## The system draws[\s\S]*?(?=## )/, ""), "in this order:"],
    [
      RULES.replace(/(## What it is\n)[\s\S]*?(?=## )/, "$1\n"),
      "## What it is is empty",
    ],
    [
      RULES.replace("The system decides, over", "Follow"),
      `"- The system decides, over the project's tokens:"`,
    ],
  ] as const) {
    const { refusal, values } = await pack(panel(rules));
    expect(refusal).toContain(`menu-bar-panel: `);
    expect(refusal).toContain(why);
    expect(values).toBeUndefined();
  }
  const { refusal } = await pack(panel("", "[]"));
  expect(refusal?.match(/^- menu-bar-panel/gm)?.length).toBeGreaterThan(2);
});

test("a size comes from the table, the person or the platform, never from nowhere", async () => {
  for (const [files, why] of [
    [
      sized(300, 180, FROM),
      "the table's size for menu bar or tray panel is 360 by 480",
    ],
    [sized(300, 180, "It is compact."), "says where its size is from"],
    [sized(360, 480, "From the table: tray."), 'no surface "tray"'],
    [sized(360, 9000, "From the platform: its guide."), "24 to 3840"],
  ] as const)
    expect((await pack(files)).refusal).toContain(why);

  for (const from of [
    'From the person: "make it 300 by 180".',
    "From the platform: the Pebble guide.",
  ])
    expect((await pack(sized(300, 180, from))).refusal).toBeUndefined();
});

test("two surfaces in one form factor are refused, and two sizes of one surface are not", async () => {
  const two = (first: string, second: string, sizes: unknown) =>
    panel(
      RULES.replace(`- panel, 360 by 480. ${FROM}`, `${first}\n${second}`),
      JSON.stringify(sizes),
    );
  const { refusal } = await pack(
    two(
      `- panel, 360 by 480. ${FROM}`,
      "- banner, 360 by 80. From the table: notification banner.",
      [
        { name: "panel", width: 360, height: 480 },
        { name: "banner", width: 360, height: 80 },
      ],
    ),
  );
  expect(refusal).toContain(
    "menu bar or tray panel and notification banner: write a form factor for each",
  );
  const tablet = await pack(
    two(
      "- landscape, 1180 by 820. From the table: tablet.",
      "- portrait, 820 by 1180. From the table: tablet.",
      [
        { name: "landscape", width: 1180, height: 820 },
        { name: "portrait", width: 820, height: 1180 },
      ],
    ),
  );
  expect(tablet.refusal).toBeUndefined();
});

const WIDGET = `# Lock screen widget

## What it is

- A tile under the clock.

## Size

- rectangular, 160 by 72. From the table: lock screen widget.

## The system draws

- The clock.

## The look

- The system decides, over the project's tokens: one color.
- The project's look sets: nothing.
`;

test("one based on a built-in inherits its platforms and rules, and adds only what differs", async () => {
  const files = {
    "lock-screen-widget/FORM-FACTOR.md": WIDGET,
    "lock-screen-widget/based-on": "phone-app\n",
    "lock-screen-widget/sizes.json":
      '[{ "name": "rectangular", "width": 160, "height": 72 }]',
    "lock-screen-widget/platforms/ios.md": "# iOS\n\n- Sits under the clock.\n",
  };
  const { refusal, values } = await pack(files, [
    { is: "lock-screen-widget", platform: "android" },
  ]);
  expect(refusal).toBeUndefined();
  const read = readFormFactors(values ?? {});
  if ("problem" in read) throw new Error(read.problem);
  const phone = formFactorFiles()["phone-app"] ?? {};
  const made = read.formFactors[0]?.files ?? {};
  expect(Object.keys(made).sort()).toEqual(Object.keys(phone).sort());
  expect(made["platforms/android.md"]).toBe(phone["platforms/android.md"]);
  expect(made["platforms/ios.md"]).toStartWith("# iOS\n\n- Sits under");
  expect(made["platforms/ios.md"]).toContain("tab bar at the bottom");
  expect(made["FORM-FACTOR.md"]).toStartWith(WIDGET.trimEnd());
  expect(made["FORM-FACTOR.md"]).toContain("at least 48px square");
  expect(JSON.parse(made["sizes.json"] ?? "")).toEqual([
    { name: "rectangular", width: 160, height: 72 },
  ]);
});

test("one based on web-app without sizes starts from its size and its starting files", () => {
  const RULES_ALONE = { "FORM-FACTOR.md": "# Sidebar page\n" };
  const own = { ...RULES_ALONE, "based-on": "web-app" };
  const read = readFormFactors({
    [FORM_FACTOR]: [{ is: "sidebar-page", size: "phone" }],
    [OWN_FORM_FACTORS]: { "sidebar-page": own },
  });
  if ("problem" in read) throw new Error(read.problem);
  const files = read.formFactors[0]?.files ?? {};
  expect(Object.keys(files)).toContain("start/index.html");
  expect(JSON.parse(files["sizes.json"] ?? "")[0].name).toBe("phone");

  for (const [bad, why] of [
    [
      { ...own, "based-on": "tv-app" },
      "based-on is not the name of a built-in",
    ],
    [RULES_ALONE, "sizes.json"],
    [{ ...own, "start/index.html": "x" }, "start/index.html"],
  ] as const)
    expect(
      formFactorProblem({ [OWN_FORM_FACTORS]: { "sidebar-page": bad } }, {}),
    ).toContain(why);
});

test("the script knows the built-in form factors by name", async () => {
  const names = Object.keys(formFactorFiles());
  for (const name of names)
    expect(
      (await pack({ [`${name}/FORM-FACTOR.md`]: RULES })).refusal,
    ).toContain(`with ${name} in its based-on file`);
  const { refusal } = await pack({
    ...panel(),
    "menu-bar-panel/based-on": "x",
  });
  expect(refusal).toContain(names.join(", "));
});
