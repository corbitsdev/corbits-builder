import { readFileSync } from "node:fs";

type Button = { label: string; attrs: [string, string][] };

const IDEA_FLAG = "--idea";
const args = process.argv.slice(2);
const idea = args.includes(IDEA_FLAG);
const page = args.find((arg) => arg !== IDEA_FLAG) ?? "out/index.html";
const html = readFileSync(page, "utf8");

const ids = new Set<string>();
const dialogs = new Set<string>();
const screens = new Set<string>();
const states = new Set<string>();
const reached = new Set<string>();
const opens = new Set<string>();
const toasts = new Set<string>();
const routes = new Set<string>();
const buttons: Button[] = [];

// The page's script finds a button by an attribute, as in [data-open], or by its id, test id or class.
function acts([name, value]: [string, string], script: string): boolean {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const has = (pattern: string) => new RegExp(pattern).test(script);
  if (name === "class")
    return value
      .split(/\s+/)
      .some(
        (cls) =>
          cls !== "" &&
          has(
            `(?:(?:^|[\\s"'\`,>+~(])(?:button)?(?:\\.[\\w-]+)*\\.|(?:getElementsByClassName\\(\\s*|classList\\.\\w+\\([^)]*|\\[class[~|^$*]?=)["'\`](?:[^"'\`]*\\s)?)${esc(cls)}(?![\\w-])`,
          ),
      );
  if (name === "id")
    return (
      value !== "" &&
      has(
        `(?:(?:^|[\\s"'\`,>+~(])(?:button)?#|getElementById\\(\\s*["'\`]|\\[id=["'\`]?)${esc(value)}(?![\\w-])`,
      )
    );
  if (name === "data-testid")
    return value !== "" && has(`\\[data-testid=["'\`]?${esc(value)}["'\`]?\\]`);
  return (
    name !== "type" &&
    (/^(on|popovertarget|command)/.test(name) ||
      has(`\\[${esc(name)}[\\s=~|^$*\\]]`))
  );
}

let script = "";
let screen: string | null = null;
let inForm = false;
let label = "";

new HTMLRewriter()
  .on("[id], [data-open], [data-toast]", {
    element(el) {
      const id = el.getAttribute("id");
      if (id) {
        ids.add(id);
        if (el.tagName === "dialog") dialogs.add(id);
      }
      const open = el.getAttribute("data-open");
      if (open && open !== "true" && open !== "false") opens.add(open);
      const toast = el.getAttribute("data-toast");
      if (toast) toasts.add(toast);
    },
  })
  .on("[data-screen]", {
    element(section) {
      screen = section.getAttribute("data-screen");
      if (screen) screens.add(screen);
      section.onEndTag(() => {
        screen = null;
      });
    },
  })
  .on("[data-screen] > [data-state]", {
    element(state) {
      const name = state.getAttribute("data-state");
      if (screen && name) states.add(`${screen}/${name}`);
    },
  })
  .on('[href^="#/"]', {
    element(link) {
      const route = link.getAttribute("href")?.slice(2);
      if (route === undefined) return;
      routes.add(route);
      const [target = ""] = route.split("/");
      if (target !== "" && target !== screen) reached.add(target);
    },
  })
  .on("form", {
    element(form) {
      inForm = true;
      form.onEndTag(() => {
        inForm = false;
      });
    },
  })
  .on("button:not([disabled])", {
    element(button) {
      label = "";
      if (inForm && button.getAttribute("type") !== "button") return;
      const name = button.getAttribute("aria-label");
      const attrs = [...button.attributes];
      button.onEndTag(() => {
        buttons.push({ label: name ?? label.trim(), attrs });
      });
    },
    text(chunk) {
      label += chunk.text;
    },
  })
  .on("script", {
    text(chunk) {
      script += chunk.text;
      if (chunk.lastInTextNode) script += "\n";
    },
  })
  .transform(html);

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
for (const button of buttons)
  if (!button.attrs.some((attr) => acts(attr, script)))
    dead.push(
      `the button "${button.label}" has no link, dialog, toast or script`,
    );
// The page opens on its first screen, so only the others need a way in.
for (const name of [...screens].slice(1))
  if (!reached.has(name) && !script.includes(`#/${name}`))
    dead.push(`data-screen="${name}" has no link from outside it`);
// A toast's own data-open="true" or "false" says whether it shows; it opens nothing.
for (const id of opens)
  if (!dialogs.has(id))
    dead.push(`data-open="${id}" opens no <dialog id="${id}">`);
for (const id of toasts)
  if (!ids.has(id))
    dead.push(`data-toast="${id}" shows no element with that id`);
for (const route of routes) {
  const [target = "", state] = route.split("/");
  if (target !== "" && !screens.has(target))
    dead.push(`href="#/${route}" goes to no <section data-screen="${target}">`);
  else if (state !== undefined && !states.has(`${target}/${state}`))
    dead.push(
      `href="#/${route}" goes to no data-state="${state}" in that screen`,
    );
}

if (dead.length === 0) {
  console.log(`Every button, link and screen in ${page} works.`);
} else {
  console.log(
    `${page} has buttons, links or screens that do not work:\n${dead.join("\n")}`,
  );
  process.exit(1);
}
