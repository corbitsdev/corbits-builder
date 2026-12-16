import { readFileSync } from "node:fs";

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
const dead: string[] = [];

let screen: string | null = null;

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
      if (target !== screen) reached.add(target);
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

// The page opens on its first screen, so only the others need a link in.
for (const name of [...screens].slice(1))
  if (!reached.has(name))
    dead.push(`data-screen="${name}" has no #/${name} link from outside it`);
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
  console.log(
    `Every #/ link, data-open and data-toast in ${page} has its target, and every screen has a link to it.`,
  );
} else {
  console.log(
    `${page} has links, dialogs or toasts with no target, or screens with no link to them:\n${dead.join("\n")}`,
  );
  process.exit(1);
}
