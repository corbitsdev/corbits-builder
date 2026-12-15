import { readFileSync } from "node:fs";

const IDEA_FLAG = "--idea";
const args = process.argv.slice(2);
const idea = args.includes(IDEA_FLAG);
const page = args.find((arg) => arg !== IDEA_FLAG) ?? "out/index.html";
// The starter's own comments show the markup, so they would count as a screen.
const html = readFileSync(page, "utf8").replace(/<!--[\s\S]*?-->/g, "");

const values = (pattern: RegExp) =>
  new Set([...html.matchAll(pattern)].map((match) => match[1] ?? ""));

const ids = values(/\bid="([^"]+)"/g);
const screens = values(/\bdata-screen="([^"]+)"/g);
const states = values(/\bdata-state="([^"]+)"/g);

if (idea) {
  if (screens.size === 1) {
    console.log(`${page} is one screen, as an idea is.`);
    process.exit(0);
  }
  console.log(
    `${page} has ${String(screens.size)} screens (${[...screens].join(", ")}), and an idea is one: keep the <section data-screen> a person sees first and remove the others.`,
  );
  process.exit(1);
}

const dead: string[] = [];
// A toast's own data-open="true" or "false" says whether it shows; it opens nothing.
for (const id of values(/\bdata-open="([^"]+)"/g))
  if (id !== "true" && id !== "false" && !ids.has(id))
    dead.push(`data-open="${id}" opens no element with that id`);
for (const id of values(/\bdata-toast="([^"]+)"/g))
  if (!ids.has(id))
    dead.push(`data-toast="${id}" shows no element with that id`);
for (const route of values(/\bhref="#\/([^"]*)"/g)) {
  const [screen = "", state] = route.split("/");
  if (screen !== "" && !screens.has(screen))
    dead.push(`href="#/${route}" goes to no <section data-screen="${screen}">`);
  else if (state !== undefined && !states.has(state))
    dead.push(`href="#/${route}" goes to no data-state="${state}"`);
}

if (dead.length === 0) {
  console.log(`Every button and link in ${page} opens something.`);
} else {
  console.log(
    `${page} has buttons or links that open nothing:\n${dead.join("\n")}`,
  );
  process.exit(1);
}
