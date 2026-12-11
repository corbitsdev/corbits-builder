/**
 * A design bundle as the designer files it: its files by path, and the pages built from them for
 * a frame. A page has its stylesheet inlined and its screens spliced in, and carries the script
 * through which the frame and the pane around it talk.
 */
import { type, type Type } from "arktype";
import { DesignBundle } from "@corbits-builder/schemas/artifact";
import { readJson } from "../../../json.ts";

// A bundle without the page is drawn from its screens alone.
const BLANK_PAGE = "";
export const DESIGN_MEDIA_TYPE = "application/vnd.corbits-builder.design+json";
export const INDEX_PAGE = "index.html";
const MAX_EXCERPT_CHARS = 160;
const MAX_PATH_DEPTH = 256;
const MAX_PIN_NAME_CHARS = 40;
const MAX_PIN_NAME_WORDS = 4;
export const MAX_SCREEN_CHARS = 512;
const MAX_SCREENS = 100;
const PIN_HOST_STYLE =
  "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647";
const PIN_OVERLAY_CSS = [
  "button {",
  "  all: initial;",
  "  position: absolute;",
  "  box-sizing: border-box;",
  "  width: 28px;",
  "  height: 28px;",
  "  transform: translateY(-100%) scale(var(--pin-scale));",
  "  transform-origin: bottom left;",
  "  display: flex;",
  "  align-items: center;",
  "  justify-content: center;",
  "  border-radius: 50% 50% 50% 0;",
  "  background: var(--pin-fill);",
  "  color: var(--pin-text);",
  "  font: 700 12px/1 system-ui, sans-serif;",
  "  font-variant-numeric: tabular-nums;",
  "  box-shadow: 0 0 0 2px var(--pin-ring), 0 2px 6px rgb(0 0 0 / .18);",
  "  cursor: pointer;",
  "  pointer-events: auto;",
  "  transition: transform .15s cubic-bezier(.23, 1, .32, 1), box-shadow .15s ease;",
  "}",
  "button[data-selected] {",
  "  transform: translateY(-100%) scale(calc(var(--pin-scale) * 1.143));",
  "  box-shadow: 0 0 0 2px var(--pin-ring), 0 0 0 5px color-mix(in oklab, var(--pin-fill) 32%, transparent), 0 2px 6px rgb(0 0 0 / .18);",
  "}",
  "button:focus-visible {",
  "  outline: 2px solid #2563eb;",
  "  outline-offset: 4px;",
  "}",
  "[data-hover-outline] {",
  "  position: absolute;",
  "  box-sizing: border-box;",
  "  border: 2px solid #2563eb;",
  "  border-radius: 4px;",
  "  background: rgb(37 99 235 / .08);",
  "  pointer-events: none;",
  "  visibility: hidden;",
  "}",
].join("\n");
const SCREEN_PREFIX = "designs/screens/";
const STARTER_HOME_SCREEN = [
  '<section data-screen="home" data-testid="screen-home">',
  '  <div data-state="populated" data-testid="home-populated">',
  '    <h1 data-testid="home-title">Hello, world</h1>',
  "  </div>",
  "</section>",
].join("\n");

// What the frame's page may send, checked before the parent acts on it: the page is the designer's
// code, so only plain values of a bounded size are taken.
const Fraction = type("0 <= number <= 1");
const Name = type.string.atLeastLength(1).atMostLength(MAX_SCREEN_CHARS);
export const FramePoint = type([Fraction, Fraction]);
export type FramePoint = typeof FramePoint.infer;
const Spot = FramePoint;

export type DesignFiles = Readonly<Record<string, string>>;

/** A numbered pin the page draws over a tagged place, and the name it reads out. */
export type FramePin = {
  number: number;
  label: string;
  selected: boolean;
  testid?: string;
  id?: string;
  screen?: string;
  path?: readonly number[];
  spot: FrameSpot["spot"];
};

/** The page's data-screen sections, each with its data-state sections. */
export const FrameScreens = type({ screen: "string", states: "string[]" })
  .array()
  .atMostLength(MAX_SCREENS);
export type FrameScreens = typeof FrameScreens.infer;

/** The screen and state the page left unhidden. */
export const FrameShown = type({ screen: Name, state: Name.or("null") });
export type FrameShown = typeof FrameShown.infer;

/**
 * Where in the tagged element the click fell, as fractions of its box; with the element's own short
 * name, from its label or heading, when it has one.
 */
export const FrameSpot = type({
  "+": "reject",
  spot: Spot,
  "point?": FramePoint,
  "name?": type.string.atLeastLength(1).atMostLength(MAX_PIN_NAME_CHARS),
});
export type FrameSpot = typeof FrameSpot.infer;

/**
 * The place a click hit while tagging was on, its box in the page's own coordinates. An element
 * with no data-testid or id that only it carries is found again from its screen, or else from the
 * page, by the child index at each level of its path.
 */
export const FrameTag = type({
  "+": "reject",
  page: Name,
  "screen?": Name,
  "state?": Name,
  "testid?": Name,
  "id?": Name,
  "path?": type("number.integer >= 0").array().atMostLength(MAX_PATH_DEPTH),
  tag: Name,
  "excerpt?": type.string.atLeastLength(1).atMostLength(MAX_EXCERPT_CHARS),
  box: ["number", "number", "number", "number"],
});
export type FrameTag = typeof FrameTag.infer;

export const MockupScreen = type({ page: "string", hash: "string" });
export type MockupScreen = typeof MockupScreen.infer;

/** The value read by a frame message type, or null when the page sent something else. */
export function fromFrame<S extends Type>(
  schema: S,
  value: unknown,
): S["infer"] | null {
  const read = schema(value);
  if (read instanceof type.errors) return null;
  return read;
}

export function parseBundle(content: string): Record<string, string> | null {
  return readJson(content, DesignBundle)?.files ?? null;
}

function screenNameOf(path: string, html: string): string {
  const match = html.match(/data-screen=["']([^"']+)["']/);
  if (match?.[1] !== undefined) return match[1];
  return path.slice(SCREEN_PREFIX.length, -".html".length);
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

function screenFragments(files: DesignFiles, page: string): string {
  const inline = new Set<string>();
  for (const match of page.matchAll(/data-screen=["']([^"']+)["']/g)) {
    if (match[1] !== undefined) inline.add(match[1]);
  }
  const raw = Object.entries(files).filter(
    ([path]) => path.startsWith(SCREEN_PREFIX) && path.endsWith(".html"),
  );
  const filtered = raw.filter(([path, html]) => {
    if (
      path === "designs/screens/home.html" &&
      html.trim() === STARTER_HOME_SCREEN &&
      (raw.length > 1 || inline.size > 0)
    )
      return false;
    return !inline.has(screenNameOf(path, html));
  });
  const order: string[] = [];
  for (const match of page.matchAll(/href=["']#\/([^/"'\s]+)/g)) {
    if (match[1] !== undefined) order.push(match[1]);
  }
  const rank = (entry: readonly [string, string]) => {
    const index = order.indexOf(screenNameOf(entry[0], entry[1]));
    if (index === -1) return order.length;
    return index;
  };
  return filtered
    .sort((a, b) => rank(a) - rank(b) || a[0].localeCompare(b[0]))
    .map(([path, html]) => normalizeScreenHtml(path, html))
    .join("\n");
}

function spliceScreens(page: string, fragments: string): string {
  if (fragments.length === 0) return page;
  if (/<\/main>/i.test(page))
    return page.replace(/<\/main>/i, (tag) => `${fragments}\n${tag}`);
  return `${page}\n${fragments}`;
}

function mockupPage(files: DesignFiles, page: string, head: string): string {
  const withScreens = spliceScreens(page, screenFragments(files, page));
  const inlined = withScreens.replace(
    /<link\s+rel="stylesheet"\s+href="([^"]+)"\s*\/?>/g,
    (link, href: string) => {
      const css = files[`designs/${href}`];
      if (css === undefined) return link;
      return `<style>${css.replaceAll("</style", "<\\/style")}</style>`;
    },
  );
  if (/<head[^>]*>/i.test(inlined)) {
    return inlined.replace(/<head[^>]*>/i, (tag) => `${tag}${head}`);
  }
  return head + inlined;
}

function bundlePages(files: DesignFiles): string[] {
  return Object.keys(files)
    .filter(
      (path) =>
        path.startsWith("designs/") &&
        !path.startsWith(SCREEN_PREFIX) &&
        path.endsWith(".html"),
    )
    .map((path) => path.slice("designs/".length));
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

// The frame cannot be read across origins, so the page reports its screen (page and hash route)
// and is rebuilt on the screen the person was looking at. A link to another page of the bundle
// asks the parent for that page; any other link would leave the offline mockup and blank the
// frame, so it goes nowhere. The listener captures before the mockup's own script sees the click.
// Screens and states are read from the page's own data-screen / data-state sections for the
// pane's Screen menu, which also replaces any in-page mockup bar, so the frame shows only the
// app. Look tweaks arrive as a stylesheet the page keeps over its own tokens. While the parent
// has tagging on, a click names the place it hit (nearest data-testid, else id, else the
// element) and the mockup never sees it: the listener is the page's first, on the window, in the
// capture phase.
function navigator(pages: readonly string[], screen: MockupScreen): string {
  return `<script>(() => {
  const pages = ${scriptJson(pages)};
  const here = ${scriptJson(screen.page)};
  const start = ${scriptJson(screen.hash)};
  let tagging = false;

  const cap = (value, limit) => {
    if (typeof value !== "string") return undefined;
    const text = value.replace(/\\s+/g, " ").trim();
    if (!text) return undefined;
    return text.slice(0, limit);
  };

  const targetOf = (el) => {
    return el.closest("[data-testid]") ?? el.closest("[id]") ?? el;
  };

  const clampFraction = (offset, size) => {
    if (!size) return 0.5;
    return Math.min(1, Math.max(0, offset / size));
  };

  const viewportPoint = (x, y) => [
    clampFraction(x, innerWidth),
    clampFraction(y, innerHeight),
  ];

  const anchorOf = (pin) => {
    if (pin.path === undefined && pin.testid !== undefined) {
      return '[data-testid="' + CSS.escape(pin.testid) + '"]';
    }
    if (pin.path === undefined && pin.id !== undefined) {
      return "#" + CSS.escape(pin.id);
    }
    if (pin.screen !== undefined) {
      return '[data-screen="' + CSS.escape(pin.screen) + '"]';
    }
    return ":root";
  };

  addEventListener("click", (e) => {
    if (!tagging) return;
    if (e.target instanceof Element && e.target.closest("[data-builder-pins]")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!(e.target instanceof Element)) return;
    const el = targetOf(e.target);
    const rect = el.getBoundingClientRect();
    let own = null;
    if (el.matches("[data-testid],[id]")) {
      own = anchorOf({
        testid: el.getAttribute("data-testid") ?? undefined,
        id: el.id || undefined,
      });
    }
    const visibleOwn =
      own !== null &&
      [...document.querySelectorAll(own)].filter((node) => node.getClientRects().length > 0)
        .length === 1;
    let anchor = e.target.closest("[data-screen]") ?? document.documentElement;
    if (visibleOwn) anchor = el;
    const path = [];
    let node = el;
    while (node && node !== anchor && node.parentElement) {
      path.unshift([...node.parentElement.children].indexOf(node));
      node = node.parentElement;
    }
    const at = {
      page: cap(here, ${String(MAX_SCREEN_CHARS)}),
      tag: el.tagName.toLowerCase(),
      box: [rect.left + scrollX, rect.top + scrollY, rect.width, rect.height].map(Math.round),
    };
    if (node === anchor && path.length > 0) at.path = path;
    const more = {
      screen: cap(e.target.closest("[data-screen]")?.dataset.screen, ${String(MAX_SCREEN_CHARS)}),
      state: cap(e.target.closest("[data-state]")?.dataset.state, ${String(MAX_SCREEN_CHARS)}),
      testid: cap(el.getAttribute("data-testid"), ${String(MAX_SCREEN_CHARS)}),
      id: cap(el.id, ${String(MAX_SCREEN_CHARS)}),
      excerpt: cap(el.textContent, ${String(MAX_EXCERPT_CHARS)}),
    };
    for (const key in more) {
      if (more[key] !== undefined) at[key] = more[key];
    }
    const spot = {
      spot: [
        clampFraction(e.clientX - rect.left, rect.width),
        clampFraction(e.clientY - rect.top, rect.height),
      ],
      point: viewportPoint(e.clientX, e.clientY),
    };
    const rawName =
      el.getAttribute("aria-label") ??
      el.querySelector("h1,h2,h3,h4,h5,h6")?.textContent ??
      el.textContent;
    const name = cap(rawName, ${String(MAX_PIN_NAME_CHARS + 1)});
    if (
      name &&
      name.length <= ${String(MAX_PIN_NAME_CHARS)} &&
      name.split(" ").length <= ${String(MAX_PIN_NAME_WORDS)}
    ) {
      spot.name = name;
    }
    parent.postMessage({ designTag: at, designSpot: spot }, "*");
  }, true);

  const pinHost = document.createElement("div");
  const pinRoot = pinHost.attachShadow({ mode: "open" });
  const pinStyle = document.createElement("style");
  const hoverBox = document.createElement("div");
  let drawn = [];
  let placing = false;
  let pointer = null;
  pinHost.setAttribute("data-builder-pins", "");
  pinHost.style.cssText = ${scriptJson(PIN_HOST_STYLE)};
  pinStyle.textContent = ${scriptJson(PIN_OVERLAY_CSS)};
  hoverBox.setAttribute("data-hover-outline", "");
  pinRoot.append(pinStyle, hoverBox);

  const clearHover = () => {
    hoverBox.style.visibility = "hidden";
  };

  const updateHover = (target) => {
    if (!tagging || !(target instanceof Element) || target.closest("[data-builder-pins]")) {
      clearHover();
      return;
    }
    const rect = targetOf(target).getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      clearHover();
      return;
    }
    if (!pinHost.isConnected) document.documentElement.append(pinHost);
    hoverBox.style.left = Math.round(rect.left) + "px";
    hoverBox.style.top = Math.round(rect.top) + "px";
    hoverBox.style.width = Math.round(rect.width) + "px";
    hoverBox.style.height = Math.round(rect.height) + "px";
    hoverBox.style.visibility = "visible";
  };

  addEventListener("mousemove", (e) => {
    pointer = [e.clientX, e.clientY];
    if (!tagging) return;
    updateHover(e.target);
  }, true);

  addEventListener("scroll", () => {
    if (!tagging || !pointer) return;
    updateHover(document.elementFromPoint(pointer[0], pointer[1]));
  }, true);

  document.addEventListener("mouseleave", () => {
    pointer = null;
    clearHover();
  });

  addEventListener("blur", () => {
    pointer = null;
    clearHover();
  });

  const pinAt = (pin) => {
    let el = [...document.querySelectorAll(anchorOf(pin))].find(
      (node) => node.getClientRects().length > 0,
    );
    if (pin.path) {
      for (const index of pin.path) el = el?.children[index];
    }
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return [rect.left + pin.spot[0] * rect.width, rect.top + pin.spot[1] * rect.height];
  };

  const placePins = () => {
    for (const [button, pin] of drawn) {
      const at = pinAt(pin);
      if (at) {
        button.style.visibility = "visible";
        button.style.left = at[0] + "px";
        button.style.top = at[1] + "px";
      } else {
        button.style.visibility = "hidden";
      }
    }
    placing = drawn.length > 0;
    if (placing) requestAnimationFrame(placePins);
  };

  const drawPins = (list) => {
    pinRoot.replaceChildren(pinStyle, hoverBox);
    drawn = list.map((pin) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = String(pin.number);
      button.setAttribute("aria-label", pin.label);
      if (pin.selected) button.setAttribute("data-selected", "");
      button.addEventListener("click", (e) => {
        e.stopPropagation();
        const at = pinAt(pin);
        let x = e.clientX;
        let y = e.clientY;
        if (at) {
          x = at[0];
          y = at[1];
        }
        parent.postMessage(
          { designPin: pin.number, designPoint: viewportPoint(x, y) },
          "*",
        );
      });
      pinRoot.append(button);
      return [button, pin];
    });
    if (!pinHost.isConnected) document.documentElement.append(pinHost);
    if (!placing) placePins();
  };

  addEventListener("click", (e) => {
    let link = null;
    if (e.target instanceof Element) link = e.target.closest("a[href]");
    if (!link) return;
    const href = link.getAttribute("href") ?? "";
    if (href.startsWith("#")) return;
    e.preventDefault();
    const url = new URL(href, "http://mockup/" + here);
    const page = decodeURIComponent(url.pathname.slice(1));
    if (url.origin === "http://mockup" && pages.includes(page)) {
      parent.postMessage({ designPage: page, designScreen: url.hash }, "*");
    }
  }, true);

  if (start && !location.hash) location.hash = start;

  const seen = () => {
    const section = [...document.querySelectorAll("[data-screen]")].find((el) => !el.hidden);
    if (!section) return null;
    const stateEl = [...section.querySelectorAll(":scope > [data-state]")].find((el) => !el.hidden);
    let state = null;
    if (stateEl) state = stateEl.dataset.state;
    return { screen: section.dataset.screen, state };
  };

  const reportScreen = () => {
    parent.postMessage({ designScreen: location.hash, designShown: seen() }, "*");
  };

  addEventListener("hashchange", () => setTimeout(reportScreen));
  reportScreen();

  const hideMockBar = document.createElement("style");
  hideMockBar.textContent = ".mock-bar{display:none!important}";
  document.head.append(hideMockBar);

  addEventListener("DOMContentLoaded", () => {
    const designScreens = [...document.querySelectorAll("[data-screen]")].map((section) => ({
      screen: section.dataset.screen,
      states: [...section.querySelectorAll(":scope > [data-state]")].map((el) => el.dataset.state),
    }));
    parent.postMessage(
      { designScreens, designTheme: Boolean(document.querySelector("[data-theme-toggle]")) },
      "*",
    );
    reportScreen();
  });

  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const go = e.data?.designGoto;
    if (typeof go === "string") location.hash = go;
    if (Array.isArray(e.data?.designPins)) {
      const look = e.data.designPinLook;
      if (look && typeof look === "object") {
        for (const [key, value] of Object.entries(look)) {
          if (key.startsWith("--pin-") && typeof value === "string") {
            pinHost.style.setProperty(key, value);
          }
        }
      }
      drawPins(e.data.designPins);
    }
    if (typeof e.data?.designTagging === "boolean") {
      tagging = e.data.designTagging;
      if (tagging) {
        document.documentElement.style.cursor = "crosshair";
      } else {
        document.documentElement.style.cursor = "";
        clearHover();
      }
    }
    if (e.data?.designToggleTheme === true) {
      document.querySelector("[data-theme-toggle]")?.click();
    }
    const tweaks = e.data?.designTweaks;
    if (typeof tweaks === "string") {
      let styleEl = document.getElementById("builder-tweaks");
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = "builder-tweaks";
        document.head.append(styleEl);
      }
      styleEl.textContent = tweaks;
    }
  });
})();</script>`;
}

/** The bundle's first page as it loads, for a still preview that is never navigated. */
export function firstPage(files: DesignFiles): string {
  return mockupPage(files, files[`designs/${INDEX_PAGE}`] ?? BLANK_PAGE, "");
}

export function screenPage(files: DesignFiles, screen: MockupScreen): string {
  let at: MockupScreen = screen;
  if (files[`designs/${screen.page}`] === undefined) {
    at = { page: INDEX_PAGE, hash: "" };
  }
  return mockupPage(
    files,
    files[`designs/${at.page}`] ?? BLANK_PAGE,
    navigator(bundlePages(files), at),
  );
}
