import { stat } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  DEAD_CONTROLS_SCRIPT,
  failedScript,
  isAllowedFontUrl,
  MAX_MOCKUP_SCRIPT_CHARS,
  PAGE_FACTS_SCRIPT,
  uncoveredRequirements,
} from "./steps.ts";

const STATIC_QUIET_MS = 50;
const LIVE_QUIET_MS = 1_500;

// The kit's values as the designer's starter ships them (plugins/designer/starter).
const KIT_PRIMARY = "#e98428";
const KIT_FONT = '"Red Hat Display", "Open Sans", Roboto, Arial, sans-serif';
const GRADIENT = /(?:repeating-)?(?:linear|radial|conic)-gradient\(/g;
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}️/gu;
// Prose in angle brackets, like <App name>; HTML tags carry attributes and code is stripped first.
const PLACEHOLDER = /<[A-Za-z][^<>=`"]*\s[^<>=`"]*>/g;
const STARTER_HOME_SCREEN = [
  '<section data-screen="home" data-testid="screen-home">',
  '  <div data-state="populated" data-testid="home-populated">',
  '    <h1 data-testid="home-title">Hello, world</h1>',
  "  </div>",
  "</section>",
].join("\n");

if (process.argv[2] === "--help" || process.argv[2] === "-h") {
  console.log(
    "check-app            check the app here, or the mockup in .builder/designs when there is no app\ncheck-app <folder>   check that folder of static files as a mockup",
  );
  process.exit(0);
}

// A designer's workspace holds a mockup and no app, so a bare run checks the mockup. A page
// passed instead of its folder checks the folder it sits in.
const argument =
  process.argv[2] &&
  (await stat(process.argv[2]).catch(() => undefined))?.isFile()
    ? dirname(process.argv[2])
    : process.argv[2];
const staticRoot =
  argument ??
  ((await Bun.file(".builder/designs/index.html").exists()) &&
  !(await Bun.file("package.json").exists())
    ? ".builder/designs"
    : undefined);

// In the order they run; a problem's kind names the rule it breaks.
const RULES = [
  {
    kind: "design doc",
    rule: "DESIGN.md is written for this app, with no template placeholder left",
    app: false,
  },
  {
    kind: "coverage",
    rule: "DESIGN.md names every interface requirement (IR-n) the requirements list, when they list any, and every screen it lists is in the mockup",
    app: false,
  },
  {
    kind: "tokens",
    rule: "the primary color and the typeface are this product's, not the kit's defaults",
    app: false,
  },
  {
    kind: "decoration",
    rule: "surfaces are solid color tokens and UI text carries no emoji",
    app: false,
  },
  { kind: "build", rule: "bun run build passes", app: true },
  {
    kind: "start",
    rule: "bun run start answers on PORT within 15 s",
    app: true,
  },
  { kind: "browser", rule: "the headless browser is installed" },
  {
    kind: "errors",
    rule: "pages run without uncaught, console or browser errors",
  },
  { kind: "requests", rule: "every request a page makes succeeds" },
  {
    kind: "offline",
    rule: "the mockup makes no request outside itself (except Google Fonts)",
    app: false,
  },
  { kind: "blank", rule: "every page shows text" },
  { kind: "scroll", rule: "no page scrolls sideways" },
  { kind: "off screen", rule: "text stays inside the screen" },
  { kind: "spills out", rule: "controls stay inside their boxes" },
  { kind: "svg overflow", rule: "SVGs stay inside their containers" },
  {
    kind: "clipped mobile",
    rule: "controls and headings fit inside the 390px phone screen",
  },
  {
    kind: "navigation",
    rule: "navigation sits above the page heading on desktop and shows its links",
  },
  {
    kind: "dead controls",
    rule: "every link reaches a screen and state that exist, and every button opens, closes, toasts, toggles or links",
    app: false,
  },
  {
    kind: "script size",
    rule: "mockups stay static HTML and CSS without bloated inline scripts",
    app: false,
  },
].filter((rule) => rule.app === undefined || rule.app === !staticRoot);
const SHOWN_PER_RULE = 10;

type Problem = { page?: string; width?: number; kind: string; detail: string };

// Layout problems a person sees at a glance and a text-only model cannot, measured from the live
// page. A mockup and app once passed every crash check with the main navigation below the
// content, stage selects spilling out of their cards and the logo cut off the left edge.
interface LayoutProblem {
  kind: string;
  detail: string;
}

// Evaluated in the page; returns LayoutProblem[].
const LAYOUT_SCRIPT = `(() => {
  const LIMIT = 5;
  const problems = [];
  const counts = {};
  const add = (kind, detail) => {
    counts[kind] = (counts[kind] || 0) + 1;
    if (counts[kind] <= LIMIT) problems.push({ kind, detail });
  };
  const name = (el) => {
    const id = el.getAttribute("data-testid");
    const text = (el.innerText || el.value || el.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ").slice(0, 40);
    return el.tagName.toLowerCase() + (id ? "[" + id + "]" : "") + (text ? ' "' + text + '"' : "");
  };
  const visible = (el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0 && r.width > 0 && r.height > 0;
  };
  const ownText = (el) =>
    [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
  // Off-canvas drawers, menus, marquees and skip links are positioned or moved on purpose; content
  // inside a sideways-scrolling box may run past the screen edge.
  const tucked = (el, scrolling) => {
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (["fixed", "absolute", "sticky"].includes(s.position) || s.transform !== "none") return true;
      if (scrolling && a !== el && s.overflowX !== "visible") return true;
    }
    return false;
  };
  const all = [...document.body.querySelectorAll("*")].filter(visible);
  const texts = all.filter(ownText).filter((el) => !tucked(el, false)).slice(0, 400);

  for (const el of texts) {
    const r = el.getBoundingClientRect();
    if ((r.right <= 0 || r.left >= innerWidth - 1 || r.left < -2 || r.right > innerWidth + 2) && !tucked(el, true))
      add("off screen", name(el) + " runs past the edge of the screen");
  }

  for (let i = 0; i < texts.length; i++) {
    // Line boxes, so two inline runs wrapping across the same lines do not count.
    const as = [...texts[i].getClientRects()];
    for (let j = i + 1; j < texts.length; j++) {
      if (texts[i].contains(texts[j]) || texts[j].contains(texts[i])) continue;
      const hit = [...texts[j].getClientRects()].some((b) => as.some((a) => {
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return w > 0 && h > 0 && w * h > 0.25 * Math.min(a.width * a.height, b.width * b.height);
      }));
      if (hit) add("overlap", name(texts[i]) + " overlaps " + name(texts[j]));
    }
  }

  const boxed = (el) => {
    const s = getComputedStyle(el);
    return (s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent") || parseFloat(s.borderTopWidth) > 0 || parseFloat(s.borderLeftWidth) > 0;
  };
  const controls = all.filter((el) => el.matches("button, input, select, textarea, [role=button], [role=combobox]") && !tucked(el, false));
  for (const el of controls) {
    let box = el.parentElement;
    while (box && box !== document.body && !boxed(box)) box = box.parentElement;
    if (!box || box === document.body || getComputedStyle(box).overflow !== "visible") continue;
    const r = el.getBoundingClientRect();
    const c = box.getBoundingClientRect();
    if (r.left < c.left - 2 || r.right > c.right + 2 || r.bottom > c.bottom + 2)
      add("spills out", name(el) + " extends outside " + name(box));
  }

  const navs = [...document.querySelectorAll("nav, [role=navigation]")].filter(visible);
  const main = navs.sort((x, y) => y.querySelectorAll("a").length - x.querySelectorAll("a").length)[0];

  // A link counts as shown when a click at its center lands on it, so a box that clips it or a
  // layer over it hides it. Links off the screen, such as in a closed drawer, are left out.
  const links = main ? [...main.querySelectorAll("a")].filter(visible) : [];
  const onScreen = links.filter((a) => {
    const r = a.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    return x >= 0 && x < innerWidth && y >= 0 && y < innerHeight;
  });
  const shown = onScreen.filter((a) =>
    [...a.getClientRects()].some((r) => a.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))),
  );
  if (onScreen.length >= 2 && shown.length < 2) {
    // backdrop-filter, filter, transform and the like make an ancestor the box a fixed element is
    // placed in, so a fixed sidebar inside the header is sized to the header.
    let why = "";
    if (getComputedStyle(main).position === "fixed")
      for (let a = main.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        const s = getComputedStyle(a);
        const traps = ["backdropFilter", "filter", "transform", "perspective", "contain", "willChange"]
          .filter((p) => s[p] && !["none", "auto", "normal"].includes(s[p]))
          .map((p) => p.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()) + ": " + s[p]);
        if (traps.length) {
          why = "; it is position: fixed inside " + a.tagName.toLowerCase() + (a.className ? "." + String(a.className).trim().split(/ +/).join(".") : "") + ", whose " + traps.join(", ") + " makes that element the box it is placed and sized in, so keep those off the navigation's ancestors";
          break;
        }
      }
    add("navigation", name(main) + " shows " + shown.length + " of its " + onScreen.length + " links on screen; it is " + Math.round(main.getBoundingClientRect().height) + "px tall" + why);
  }

  if (innerWidth >= 1024) {
    const heading = [...document.querySelectorAll("main h1, h1")].find(visible);
    if (heading && main && getComputedStyle(main).position !== "fixed") {
      const n = main.getBoundingClientRect();
      const h = heading.getBoundingClientRect();
      if (n.top > h.bottom) add("navigation", name(main) + " starts below the page heading " + name(heading));
    }
  }
  return problems;
})()`;
type Cdp<T> = MessageEvent<T>;

const WIDTHS = [
  [1280, 800],
  [390, 844],
] as const;
const MAX_PAGES = 30;
// run_shell's executor stops a command at 120 s; stop crawling early enough to print a result. Run
// by check-stack, after the project's own commands, the crawl ends by check-stack's deadline.
const DEADLINE =
  Number(process.env["CHECK_STACK_DEADLINE"]) || Date.now() + 100_000;
// A word on progress for the person watching, on stderr with the prefix the hub's sandbox relays.
// Only when the hub runs this check: an agent running it itself reads stderr and needs no such lines.
const progress = (line: string) => {
  if (process.env["SB_PROGRESS"]) console.error(`progress: ${line}`);
};

const problems: Problem[] = [];
// Overlap misfired 30 times across 8 well-built sites at two widths, so it is reported, not failed.
const notes: Problem[] = [];
const visited: string[] = [];
const queue = ["/"];
// By request id: a redirect announces the same id again but finishes once.
const inFlight = new Set<string>();
const requestUrls = new Map<string, string>();

const where = (p: Problem) =>
  p.page === undefined ? "" : `${p.page} at ${p.width}px: `;

// Prints the verdict and the checklist and exits. stoppedAt is the rule a run could not get past;
// the rules after it were not reached.
function finish(stoppedAt?: string): never {
  const unique = [
    ...new Map(
      problems.map((p) => [`${p.page} ${p.kind} ${p.detail}`, p]),
    ).values(),
  ];
  const pages = visited.length ? ` across ${visited.length} page(s)` : "";
  console.log(
    unique.length
      ? `check failed: ${unique.length} problem(s)${pages}`
      : `check passed: ${staticRoot ? `served ${staticRoot}` : "built, started,"} and opened ${visited.join(", ")} at 1280 and 390 px with no errors`,
  );
  const stop = RULES.findIndex((rule) => rule.kind === stoppedAt);
  RULES.forEach(({ kind, rule }, index) => {
    if (stop !== -1 && index > stop)
      return console.log(`- ${rule} (not reached)`);
    const failed = unique.filter((p) => p.kind === kind);
    console.log(`${failed.length ? "✗" : "✓"} ${rule}`);
    for (const p of failed.slice(0, SHOWN_PER_RULE))
      console.log(`    ${where(p)}${p.detail.slice(0, 400)}`);
    if (failed.length > SHOWN_PER_RULE)
      console.log(`    and ${failed.length - SHOWN_PER_RULE} more`);
  });
  const unvisited = [
    ...new Set(queue.filter((link) => !visited.includes(link))),
  ];
  if (stop === -1 && unvisited.length)
    console.log(`not opened (page or time limit): ${unvisited.join(", ")}`);
  const noted = [
    ...new Map(notes.map((p) => [`${p.page} ${p.detail}`, p])).values(),
  ];
  if (noted.length)
    console.log(
      `layout notes (check these look intended):\n${noted
        .slice(0, 20)
        .map((p) => `- ${where(p)}${p.detail.slice(0, 200)}`)
        .join("\n")}`,
    );
  process.exit(unique.length ? 1 : 0);
}

function fail(kind: string, detail: string): never {
  problems.push({ kind, detail });
  finish(kind);
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address
          ? resolve(address.port)
          : reject(new Error("no free port")),
      );
    });
  });

function screenNameOf(path: string, html: string): string {
  const match = html.match(/data-screen=["']([^"']+)["']/);
  if (match?.[1] !== undefined) return match[1];
  return basename(path, ".html");
}

function normalizeScreenHtml(path: string, html: string): string {
  const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? html;
  const withoutScripts = body
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .trim();
  if (/data-screen=/.test(withoutScripts)) return withoutScripts;
  const name = screenNameOf(path, withoutScripts);
  return `<section data-screen="${name}">\n${withoutScripts}\n</section>`;
}

function spliceScreens(index: string, entries: [string, string][]): string {
  const inline = new Set(
    [...index.matchAll(/data-screen=["']([^"']+)["']/g)].flatMap((m) =>
      m[1] === undefined ? [] : [m[1]],
    ),
  );
  const filtered = entries.filter(([path, html]) => {
    if (
      path === "screens/home.html" &&
      html.trim() === STARTER_HOME_SCREEN &&
      (entries.length > 1 || inline.size > 0)
    )
      return false;
    return !inline.has(screenNameOf(path, html));
  });
  if (!filtered.length) return index;
  const order = [...index.matchAll(/href=["']#\/([^/"'\s]+)/g)].flatMap((m) =>
    m[1] === undefined ? [] : [m[1]],
  );
  const rank = (entry: [string, string]) => {
    const pos = order.indexOf(screenNameOf(entry[0], entry[1]));
    return pos === -1 ? order.length : pos;
  };
  const fragments = filtered
    .sort((a, b) => rank(a) - rank(b) || a[0].localeCompare(b[0]))
    .map(([path, html]) => normalizeScreenHtml(path, html))
    .join("\n");
  if (/<\/main>/i.test(index))
    return index.replace(/<\/main>/i, (tag) => `${fragments}\n${tag}`);
  return `${index}\n${fragments}`;
}

async function readMockupIndex(root: string): Promise<string | undefined> {
  const index = Bun.file(join(root, "index.html"));
  if (!(await index.exists())) return undefined;
  const paths = await Array.fromAsync(
    new Bun.Glob("screens/*.html").scan({ cwd: root }),
  );
  const entries = await Promise.all(
    paths.map(async (path): Promise<[string, string]> => [
      path,
      await Bun.file(join(root, path)).text(),
    ]),
  );
  return spliceScreens(await index.text(), entries);
}

// The workspace's documents sit in .inputs beside .builder.
async function checkCoverage(
  root: string,
  design: string,
  mockup: string | undefined,
) {
  const requirements = Bun.file(
    join(root, "..", "..", ".inputs", "requirements.md"),
  );
  const unnamed = uncoveredRequirements(
    (await requirements.exists()) ? await requirements.text() : undefined,
    design,
  );
  if (unnamed.length)
    problems.push({
      kind: "coverage",
      detail: `DESIGN.md names no screen or data source for ${unnamed.join(", ")} from the requirements`,
    });
  const screens = new Set(
    [
      ...(mockup === undefined
        ? []
        : mockup.matchAll(/data-screen=["']([^"']+)["']/g)),
    ].map((m) => m[1]),
  );
  const missing = [
    ...new Set(
      [...design.matchAll(/\(mockup `#\/([^/`]+)/g)].map(
        ([, name]) => name ?? "",
      ),
    ),
  ].filter((name) => name && !name.startsWith("<") && !screens.has(name));
  if (missing.length)
    problems.push({
      kind: "coverage",
      detail: `DESIGN.md lists screen(s) the mockup has no data-screen for: ${missing.join(", ")}`,
    });
}

async function checkDesign(root: string, mockup: string | undefined) {
  const doc = Bun.file(join(root, "..", "DESIGN.md"));
  const design = (await doc.exists()) ? await doc.text() : undefined;
  // The person may ask for emoji; the direction records it on its Icons line.
  const emojiChosen = /^- Icons:(?!.*lucide).*\bemoji\b/im.test(design ?? "");
  if (design === undefined)
    problems.push({ kind: "design doc", detail: "DESIGN.md is missing" });
  else {
    const prose = design
      .replace(/```[\s\S]*?```/g, "")
      .replace(/`[^`\n]*`/g, "");
    const left = [
      ...new Set(
        prose
          .match(PLACEHOLDER)
          ?.map((p) => p.replace(/\s+/g, " ").slice(0, 40)),
      ),
    ];
    if (left.length)
      problems.push({
        kind: "design doc",
        detail: `DESIGN.md still has ${left.length} template placeholder(s): ${left.slice(0, 5).join(", ")}`,
      });
    await checkCoverage(root, design, mockup);
  }
  const files = await Array.fromAsync(
    new Bun.Glob("**/*.{html,css,js,mjs}").scan({ cwd: root }),
  );
  let externalScriptChars = 0;
  for (const path of files.sort()) {
    const text = await Bun.file(join(root, path)).text();
    if (path.endsWith(".js") || path.endsWith(".mjs"))
      externalScriptChars += text.length;
    const light = text.match(/:root\s*\{[^}]*\}/)?.[0] ?? "";
    if (
      light
        .match(/--primary:\s*([^;]+);/)?.[1]
        ?.trim()
        .toLowerCase() === KIT_PRIMARY
    )
      problems.push({
        kind: "tokens",
        detail: `${path}: --primary is still the kit's ${KIT_PRIMARY}; set the hue this product's direction calls for`,
      });
    if (light.match(/--font-sans:\s*([^;]+);/)?.[1]?.trim() === KIT_FONT)
      problems.push({
        kind: "tokens",
        detail: `${path}: --font-sans is still the kit's stack; set a type voice from fonts every device has`,
      });
    const gradients = text.match(GRADIENT)?.length ?? 0;
    if (gradients)
      problems.push({
        kind: "decoration",
        detail: `${path}: ${gradients} CSS gradient(s); give each surface a solid color token`,
      });
    const emoji = emojiChosen ? [] : (text.match(EMOJI) ?? []);
    if (emoji.length)
      problems.push({
        kind: "decoration",
        detail: `${path}: ${emoji.length} emoji (${[...new Set(emoji)].slice(0, 5).join(" ")}); use lucide icons or words, or record the person's request for emoji on DESIGN.md's Icons line`,
      });
  }
  if (externalScriptChars > MAX_MOCKUP_SCRIPT_CHARS)
    problems.push({
      kind: "script size",
      detail: `mockup script files total ${externalScriptChars} characters (limit ${MAX_MOCKUP_SCRIPT_CHARS}); keep mockups static HTML and CSS and rely on the starter script`,
    });
  return externalScriptChars;
}

let origin: string;
let stop: () => void;
let mockupExternalScriptChars = 0;
if (staticRoot) {
  const root = resolve(staticRoot);
  const indexHtml = await readMockupIndex(root);
  mockupExternalScriptChars = await checkDesign(root, indexHtml);
  const files = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const path = decodeURIComponent(new URL(request.url).pathname);
      const target = join(
        root,
        path.endsWith("/") ? `${path}index.html` : path,
      );
      if (target === join(root, "index.html") && indexHtml !== undefined)
        return new Response(indexHtml, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      const file = Bun.file(target);
      return (await file.exists()) &&
        resolve(file.name ?? "").startsWith(root + sep)
        ? new Response(file)
        : new Response("not found", { status: 404 });
    },
  });
  origin = `http://127.0.0.1:${files.port}`;
  stop = () => files.stop(true);
} else {
  if (process.env["CHECK_APP_SKIP_BUILD"] !== "1") {
    const failed = await failedScript("build");
    if (failed !== undefined) fail("build", failed);
  }
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  progress("checking the app: starting it");
  const server = Bun.spawn(["bun", "run", "start"], {
    env: { ...process.env, PORT: String(port) },
    stdout: "ignore",
    stderr: "pipe",
  });
  const serverLog = new Response(server.stderr).text();
  let up = false;
  for (let attempt = 0; attempt < 60 && !up; attempt++) {
    up = await fetch(origin).then(
      (response) => response.ok,
      () => false,
    );
    if (!up) await Bun.sleep(250);
  }
  if (!up) {
    server.kill();
    fail("start", `no answer; its output:\n${(await serverLog).slice(-3000)}`);
  }
  stop = () => server.kill();
}

// The sandbox setup unpacks Chrome's headless shell under $HOME/browsers. A sandboxed process may not
// register Mach services, so Chrome runs as one process with its own sandbox off.
// With no browser installed the folder is not there at all, which is the same finding.
const installedBrowsers = async () => {
  try {
    return await Array.fromAsync(
      new Bun.Glob("chrome-headless-shell-*/chrome-headless-shell").scan({
        cwd: join(homedir(), "browsers"),
        absolute: true,
      }),
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return [];
    throw error;
  }
};
const [chrome] = await installedBrowsers();
if (!chrome) {
  stop();
  fail("browser", "nothing under $HOME/browsers");
}

let page = "/";
let width: number = WIDTHS[0][0];
const report = (kind: string, detail: unknown) =>
  problems.push({ page, width, kind, detail: String(detail) });
const describe = (value: unknown) => {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && "description" in value)
    return value.description;
  return JSON.stringify(value);
};

async function checkPages(chromePath: string): Promise<void> {
  const view = new Bun.WebView({
    backend: {
      type: "chrome",
      path: chromePath,
      argv: ["--single-process", "--no-zygote", "--no-sandbox"],
    },
    width,
    height: WIDTHS[0][1],
    console: (type, ...args) => {
      if (type === "error")
        report("errors", `console error: ${args.map(describe).join(" ")}`);
    },
  });
  await view.navigate(origin);
  await view.cdp("Network.enable");
  await view.cdp("Log.enable");

  let lastActivity = Date.now();
  const started = (id: string) => {
    inFlight.add(id);
    lastActivity = Date.now();
  };
  const finished = (id: string) => {
    inFlight.delete(id);
    lastActivity = Date.now();
  };
  view.addEventListener(
    "Runtime.exceptionThrown",
    (
      event: Cdp<{
        exceptionDetails: {
          text: string;
          exception?: { description?: string };
        };
      }>,
    ) =>
      report(
        "errors",
        `uncaught error: ${event.data.exceptionDetails.exception?.description ?? event.data.exceptionDetails.text}`,
      ),
  );
  view.addEventListener(
    "Log.entryAdded",
    (
      event: Cdp<{ entry: { level: string; source: string; text: string } }>,
    ) => {
      if (
        event.data.entry.level === "error" &&
        event.data.entry.source !== "network"
      )
        report("errors", `browser error: ${event.data.entry.text}`);
    },
  );
  view.addEventListener(
    "Network.requestWillBeSent",
    (event: Cdp<{ requestId: string; request: { url: string } }>) => {
      const url = event.data.request.url;
      requestUrls.set(event.data.requestId, url);
      started(event.data.requestId);
      if (
        staticRoot &&
        url.startsWith("http") &&
        new URL(url).origin !== origin &&
        !isAllowedFontUrl(url)
      )
        report("offline", url);
    },
  );
  view.addEventListener(
    "Network.loadingFinished",
    (event: Cdp<{ requestId: string }>) => {
      requestUrls.delete(event.data.requestId);
      finished(event.data.requestId);
    },
  );
  view.addEventListener(
    "Network.loadingFailed",
    (
      event: Cdp<{ requestId: string; canceled?: boolean; errorText: string }>,
    ) => {
      const url = requestUrls.get(event.data.requestId);
      requestUrls.delete(event.data.requestId);
      finished(event.data.requestId);
      if (!event.data.canceled && !(url !== undefined && isAllowedFontUrl(url)))
        report("requests", `failed: ${event.data.errorText}`);
    },
  );
  view.addEventListener(
    "Network.responseReceived",
    (event: Cdp<{ response: { status: number; url: string } }>) => {
      if (
        event.data.response.status >= 400 &&
        !isAllowedFontUrl(event.data.response.url)
      )
        report(
          "requests",
          `HTTP ${event.data.response.status} ${event.data.response.url}`,
        );
    },
  );

  // A live app stays quiet long enough for a data library's first retry (TanStack Query waits
  // 1 s) to fail; a static mockup has no backend to retry.
  // A stream or long poll never finishes, so a page settles after 5 s at most.
  let quietMs = LIVE_QUIET_MS;
  if (staticRoot) quietMs = STATIC_QUIET_MS;
  const pollMs = Math.min(quietMs, 100);
  const settle = async () => {
    const deadline = Math.min(Date.now() + 5_000, DEADLINE);
    while (
      Date.now() < deadline &&
      (inFlight.size > 0 || Date.now() - lastActivity < quietMs)
    )
      await Bun.sleep(pollMs);
    inFlight.clear();
  };

  const checkedScriptDocs = new Set<string>();
  while (queue.length && visited.length < MAX_PAGES && Date.now() < DEADLINE) {
    const path = queue.shift()!;
    if (visited.includes(path)) continue;
    visited.push(path);
    const ahead = new Set(queue.filter((link) => !visited.includes(link))).size;
    progress(
      `${staticRoot ? "checking the mockup" : "checking the app"}: page ${String(visited.length)}, ${String(ahead)} more to open`,
    );
    page = path;
    for (const [w, h] of WIDTHS) {
      width = w;
      await view.resize(w, h);
      // A hash-only change never finishes a navigation, so every visit starts from a blank page.
      await view.navigate("about:blank");
      await view.navigate(origin + path);
      await settle();
      const facts = await view.evaluate<{
        text: number;
        overflow: boolean;
        links: string[];
        svgOverflow: boolean;
        clippedMobile: boolean;
        scriptChars: number;
      }>(PAGE_FACTS_SCRIPT);
      if (facts.text === 0) report("blank", "the page shows no text");
      if (facts.overflow) report("scroll", "content is wider than the screen");
      if (facts.svgOverflow)
        report("svg overflow", "an SVG extends past its container bounds");
      if (facts.clippedMobile)
        report(
          "clipped mobile",
          "a visible control or heading extends past the phone viewport",
        );
      const docPath = new URL(origin + path).pathname;
      if (
        staticRoot &&
        w === WIDTHS[0][0] &&
        mockupExternalScriptChars <= MAX_MOCKUP_SCRIPT_CHARS &&
        !checkedScriptDocs.has(docPath)
      ) {
        checkedScriptDocs.add(docPath);
        const totalScriptChars = facts.scriptChars + mockupExternalScriptChars;
        if (totalScriptChars > MAX_MOCKUP_SCRIPT_CHARS)
          report(
            "script size",
            `mockup script content is ${totalScriptChars} characters (limit ${MAX_MOCKUP_SCRIPT_CHARS}); keep mockups static HTML and CSS and rely on the starter script`,
          );
      }
      for (const found of await view.evaluate<LayoutProblem[]>(LAYOUT_SCRIPT))
        if (found.kind === "overlap") notes.push({ page, width, ...found });
        else report(found.kind, found.detail);
      queue.push(...facts.links.filter((link) => !visited.includes(link)));
      if (staticRoot && visited.length === 1 && w === WIDTHS[0][0])
        for (const detail of await view.evaluate<string[]>(
          DEAD_CONTROLS_SCRIPT,
        ))
          report("dead controls", detail);
    }
  }
  view.close();
}

await checkPages(chrome);
stop();
if (!visited.length)
  fail(
    "errors",
    "no page was opened: the steps before the browser used up the 100 s time limit",
  );
finish();
