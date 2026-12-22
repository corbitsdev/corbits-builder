import { readdir } from "node:fs/promises";
import { join } from "node:path";

// Packs the form factors in form-factors/ into the project values that builder files save takes.

const FOLDER = "form-factors";
const FILES = ["FORM-FACTOR.md", "sizes.json"];

function stop(why: string): never {
  console.error(why);
  process.exit(1);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parsed(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return stop(`${what} is not JSON.`);
  }
}

const isLength = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

const isSize = (value: unknown) =>
  isRecord(value) &&
  Object.keys(value).length === 3 &&
  typeof value["name"] === "string" &&
  value["name"] !== "" &&
  isLength(value["width"]) &&
  isLength(value["height"]);

async function filesOf(name: string): Promise<Record<string, string>> {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name))
    stop(`${name} is not a name: use lowercase words joined by hyphens.`);
  const files: Record<string, string> = {};
  for (const file of FILES) {
    const path = join(FOLDER, name, file);
    const text = await Bun.file(path)
      .text()
      .catch(() => stop(`There is no ${path}.`));
    if (text.trim() === "") stop(`${path} is empty.`);
    files[file] = text;
  }
  const sizes = parsed(files["sizes.json"] ?? "", `${name}/sizes.json`);
  if (!Array.isArray(sizes) || sizes.length === 0 || !sizes.every(isSize))
    stop(
      `${name}/sizes.json is not a list such as [{ "name": "panel", "width": 320, "height": 400 }].`,
    );
  return files;
}

const uses = parsed(
  Bun.argv[2] ?? stop(`usage: bun pack.ts '[{ "is": "<name>" }]'`),
  "The list of form factors",
);
if (
  !Array.isArray(uses) ||
  uses.length === 0 ||
  !uses.every((use) => isRecord(use) && typeof use["is"] === "string")
)
  stop('The form factors are a list such as [{ "is": "mac-menu-bar" }].');

const entries = await readdir(FOLDER, { withFileTypes: true }).catch(() =>
  stop(`There is no ${FOLDER} folder here. Run this from your workspace.`),
);
const names = entries
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => name)
  .sort();
if (names.length === 0) stop(`${FOLDER} holds no form factor.`);

const own: Record<string, Record<string, string>> = {};
for (const name of names) own[name] = await filesOf(name);

const out = join(FOLDER, "values.json");
await Bun.write(
  out,
  `${JSON.stringify({ "design.form-factors": own, "design.form-factor": uses }, null, 2)}\n`,
);
console.log(`Wrote ${out} with ${names.join(", ")}.`);
