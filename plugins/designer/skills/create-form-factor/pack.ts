import { readdir } from "node:fs/promises";
import { join } from "node:path";

// Packs the form factors in form-factors/ into the project values that builder files save takes.

const FOLDER = "form-factors";
const RULES = "FORM-FACTOR.md";
const SIZES = "sizes.json";
const BASE = "based-on";
const PLATFORMS = "platforms";
const BUILT_IN = ["phone-app", "watch-app", "web-app"];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SIDE = { least: 24, most: 3840 };

const OUTLINE = [
  "What it is",
  "How it is used",
  "Size",
  "The system draws",
  "The look",
  "Do and do not",
];
// What a built-in form factor never answers for the surface that is based on it.
const OWN_ANSWERS = ["What it is", "The system draws", "The look"];
const LOOK = [
  "The system decides, over the project's tokens:",
  "The project's look sets:",
];

type Size = { name: string; width: number; height: number };

function stop(why: string): never {
  console.error(why);
  process.exit(1);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isSize = (value: unknown): value is Size =>
  isRecord(value) &&
  Object.keys(value).length === 3 &&
  typeof value["name"] === "string" &&
  value["name"] !== "" &&
  Number.isInteger(value["width"]) &&
  Number.isInteger(value["height"]);

async function textOf(path: string) {
  const file = Bun.file(path);
  return (await file.exists()) ? file.text() : undefined;
}

const shape = ({ width, height }: Size) =>
  `${String(width)} by ${String(height)}`;

/** The sizes of each surface in SKILL.md's table, the one place they are written. */
const TABLE = new Map(
  [
    ...((await textOf(join(import.meta.dir, "SKILL.md"))) ?? "").matchAll(
      /^\| ([^|]+) \| ([^|]*\d+ by \d+[^|]*) \|/gm,
    ),
  ].map(([, surface = "", sizes = ""]) => [
    surface.trim().toLowerCase(),
    sizes.match(/\d+ by \d+/g) ?? [],
  ]),
);

/** The lines under each `## ` heading, by heading in the order they come. */
function sectionsOf(rules: string) {
  return new Map(
    rules
      .split(/^## /m)
      .slice(1)
      .map((part) => {
        const [heading = "", ...lines] = part.split("\n");
        return [heading.trim(), lines.filter((line) => line.trim() !== "")];
      }),
  );
}

function outlineProblems(
  sections: ReadonlyMap<string, readonly string[]>,
  required: readonly string[],
) {
  const said: string[] = [];
  const headings = [...sections.keys()];
  const expected = OUTLINE.filter(
    (heading) => required.includes(heading) || sections.has(heading),
  );
  if (headings.join("\n") !== expected.join("\n"))
    said.push(
      `${RULES} needs these headings and no others, in this order: ${expected.map((heading) => `## ${heading}`).join(", ")}. It has ${headings.map((heading) => `## ${heading}`).join(", ") || "none"}.`,
    );
  for (const heading of expected)
    if (sections.get(heading)?.length === 0)
      said.push(`## ${heading} is empty: add a line that starts with "- ".`);
  const look = sections.get("The look");
  for (const line of LOOK)
    if (look && !look.some((each) => each.startsWith(`- ${line} `)))
      said.push(
        `## The look needs a line that starts "- ${line}", with "nothing" after it when that is so.`,
      );
  return said;
}

/** What is wrong with where one size is from, and the surface of the table it is from, if any. */
function sizeSource(size: Size, lines: readonly string[]) {
  const line = lines.find((each) =>
    each.startsWith(`- ${size.name}, ${shape(size)}.`),
  );
  const source = line?.match(
    /From the (table|person|platform): (.*?\w.*?)\.?$/,
  );
  if (!source)
    return {
      problem: `## Size needs a line for ${size.name} that says where its size is from: "- ${size.name}, ${shape(size)}. From the table: <surface>." or "From the person: <their words>." or, for a surface not in the table, "From the platform: <what documents it>."`,
    };
  if (source[1] !== "table") return {};
  const surface = (source[2] ?? "").toLowerCase();
  const known = TABLE.get(surface);
  if (known === undefined)
    return {
      problem: `the table has no surface "${surface}". Its surfaces are ${[...TABLE.keys()].join(", ")}.`,
    };
  return known.some((each) => each === shape(size))
    ? { surface }
    : {
        surface,
        problem: `the table's size for ${surface} is ${known.join(" or ")}, and ${size.name} is ${shape(size)}. Use the table's size, or say the person's words when they gave this one.`,
      };
}

function sizesProblems(text: string, lines: readonly string[]) {
  const sizes = parsed(text);
  if (!Array.isArray(sizes) || sizes.length === 0 || !sizes.every(isSize))
    return [
      `${SIZES} is not a list such as [{ "name": "panel", "width": 360, "height": 480 }].`,
    ];
  const said = sizes.flatMap((size) =>
    [size.width, size.height].some(
      (side) => side < SIDE.least || side > SIDE.most,
    )
      ? [
          `${size.name} is ${shape(size)}: each side is ${String(SIDE.least)} to ${String(SIDE.most)} CSS px. Divide a screen's pixels by its scale.`,
        ]
      : [],
  );
  const sources = sizes.map((size) => sizeSource(size, lines));
  for (const { problem } of sources) if (problem) said.push(problem);
  const surfaces = new Set(sources.flatMap(({ surface }) => surface ?? []));
  if (surfaces.size > 1)
    said.push(
      `its sizes are for different surfaces, ${[...surfaces].join(" and ")}: write a form factor for each, in a folder of its own.`,
    );
  return said;
}

async function platformFiles(folder: string, said: string[]) {
  const files: Record<string, string> = {};
  const names = await readdir(join(folder, PLATFORMS)).catch(
    (): string[] => [],
  );
  for (const name of names.sort()) {
    const path = `${PLATFORMS}/${name}`;
    const text = (await textOf(join(folder, path))) ?? "";
    if (!name.endsWith(".md") || !SLUG.test(name.slice(0, -".md".length)))
      said.push(
        `${path} is not a platform's rules: name it ${PLATFORMS}/<platform>.md in lowercase, such as ${PLATFORMS}/macos.md.`,
      );
    else if (text.trim() === "") said.push(`${path} is empty.`);
    else files[path] = text;
  }
  return files;
}

/** A form factor's files as they are saved, and everything that must be fixed before they can be. */
async function read(name: string) {
  const folder = join(FOLDER, name);
  const said: string[] = [];
  if (!SLUG.test(name))
    said.push("its name is not lowercase words joined by hyphens.");
  if (BUILT_IN.includes(name))
    said.push(
      `its name is a built-in one's. Give the folder a name of its own, with ${name} in its ${BASE} file.`,
    );
  const base = (await textOf(join(folder, BASE)))?.trim();
  if (base !== undefined && !BUILT_IN.includes(base))
    said.push(
      `${BASE} holds "${base}": write one built-in name in it, ${BUILT_IN.join(", ")}, or delete it.`,
    );
  const files: Record<string, string> =
    base === undefined ? {} : { [BASE]: base };
  const rules = await textOf(join(folder, RULES));
  const sizes = await textOf(join(folder, SIZES));
  if (rules === undefined) said.push(`there is no ${join(folder, RULES)}.`);
  else {
    files[RULES] = rules;
    if (!/^# \S/.test(rules)) said.push(`${RULES} starts with "# <title>".`);
    const sections = sectionsOf(rules);
    const required =
      base === undefined
        ? OUTLINE
        : [...OWN_ANSWERS, ...(sizes === undefined ? [] : ["Size"])];
    said.push(...outlineProblems(sections, required));
    if (sizes !== undefined)
      said.push(...sizesProblems(sizes, sections.get("Size") ?? []));
  }
  if (sizes !== undefined) files[SIZES] = sizes;
  else if (base === undefined) said.push(`there is no ${join(folder, SIZES)}.`);
  Object.assign(files, await platformFiles(folder, said));
  return { name, files, said };
}

const uses = parsed(
  Bun.argv[2] ?? stop(`usage: bun pack.ts '[{ "is": "<name>" }]'`),
);
if (
  !Array.isArray(uses) ||
  uses.length === 0 ||
  !uses.every((use) => isRecord(use) && typeof use["is"] === "string")
)
  stop(
    'The form factors are a JSON list such as [{ "is": "menu-bar-panel" }].',
  );

const entries = await readdir(FOLDER, { withFileTypes: true }).catch(() =>
  stop(`There is no ${FOLDER} folder here. Run this from your workspace.`),
);
const names = entries
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => name)
  .sort();
if (names.length === 0) stop(`${FOLDER} holds no form factor.`);

const packed = await Promise.all(names.map(read));
const wrong = packed.flatMap(({ name, said }) =>
  said.map((problem) => `- ${name}: ${problem}`),
);
if (wrong.length > 0)
  stop(`Nothing was written. Fix these and run it again:\n${wrong.join("\n")}`);

const out = join(FOLDER, "values.json");
await Bun.write(
  out,
  `${JSON.stringify(
    {
      "design.form-factors": Object.fromEntries(
        packed.map(({ name, files }) => [name, files]),
      ),
      "design.form-factor": uses,
    },
    null,
    2,
  )}\n`,
);
console.log(`Wrote ${out} with ${names.join(", ")}.`);
