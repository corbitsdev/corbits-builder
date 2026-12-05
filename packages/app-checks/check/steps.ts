export const MAX_MOCKUP_SCRIPT_CHARS = 14_000;
export const MOBILE_CLIP_MAX_WIDTH = 420;

export const DEAD_CONTROLS_SCRIPT = `(() => {
  const name = (el) => el.dataset.testid || el.textContent.trim().replace(/\\s+/g, " ").slice(0, 40);
  const dead = [];
  const linked = new Set();
  for (const a of document.querySelectorAll('a[href^="#/"]')) {
    const [screen, state] = a.getAttribute("href").slice(2).split("/");
    linked.add(screen);
    const target = [...document.querySelectorAll("[data-screen]")].find((s) => s.dataset.screen === screen);
    if (!target) dead.push(name(a) + " links to #/" + screen + ", which has no data-screen");
    else if (state && !target.querySelector(":scope > [data-state='" + state + "']"))
      dead.push(name(a) + " links to state " + state + " of " + screen + ", which has no such data-state");
  }
  for (const s of document.querySelectorAll("[data-screen]"))
    if (s.dataset.screen && !linked.has(s.dataset.screen))
      dead.push("screen " + s.dataset.screen + " has no #/" + s.dataset.screen + " link to reach it (add <a href='#/" + s.dataset.screen + "'> in nav or another screen, or remove the orphan [data-screen])");
  for (const el of document.querySelectorAll("[data-open]:not([data-open=true]):not([data-open=false])"))
    if (document.getElementById(el.dataset.open)?.tagName !== "DIALOG")
      dead.push(name(el) + " opens #" + el.dataset.open + ", which is not a dialog");
  for (const el of document.querySelectorAll("[data-toast]"))
    if (!document.getElementById(el.dataset.toast))
      dead.push(name(el) + " shows toast #" + el.dataset.toast + ", which is missing");
  return [...new Set(dead)];
})()`;

export interface PageFinding {
  kind: string;
  detail: string;
}

export interface PageFacts {
  findings: PageFinding[];
  links: string[];
  scriptChars: number;
}

interface BrowserNode {
  nodeType: number;
  textContent: string | null;
}

interface BrowserRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

interface BrowserStyle {
  backdropFilter: string;
  backgroundColor: string;
  borderLeftWidth: string;
  borderTopWidth: string;
  contain: string;
  display: string;
  filter: string;
  opacity: string;
  overflow: string;
  overflowX: string;
  overflowY: string;
  perspective: string;
  position: string;
  textOverflow: string;
  transform: string;
  visibility: string;
  willChange: string;
}

interface BrowserElement {
  childNodes: Iterable<BrowserNode>;
  className: string | { baseVal: string };
  clientHeight: number;
  clientWidth: number;
  href?: string | { baseVal: string };
  innerText: string;
  parentElement: BrowserElement | null;
  scrollHeight: number;
  scrollWidth: number;
  tagName: string;
  textContent: string | null;
  type?: string;
  value?: string;
  closest(selector: string): BrowserElement | null;
  contains(other: BrowserElement | null): boolean;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): BrowserRect;
  getClientRects(): Iterable<BrowserRect>;
  matches(selector: string): boolean;
  querySelectorAll(selector: string): Iterable<BrowserElement>;
}

interface BrowserDocument {
  body: BrowserElement;
  documentElement: BrowserElement;
  elementFromPoint(x: number, y: number): BrowserElement | null;
  querySelectorAll(selector: string): Iterable<BrowserElement>;
}

// Evaluated inside headless Chrome via toString() so the browser check stays typechecked and readable.
function collectPageFacts(
  doc: BrowserDocument,
  win: { innerWidth: number; innerHeight: number },
  loc: { href: string; origin: string },
  getStyle: (el: BrowserElement) => BrowserStyle,
  mobileMaxWidth: number,
): PageFacts {
  const limit = 5;
  const findings: PageFinding[] = [];
  const counts: Record<string, number> = {};
  const add = (kind: string, detail: string) => {
    const next = (counts[kind] ?? 0) + 1;
    counts[kind] = next;
    if (next <= limit) findings.push({ kind, detail });
  };

  const describeEl = (el: BrowserElement): string => {
    const id = el.getAttribute("data-testid");
    const raw = el.innerText || el.value || el.getAttribute("aria-label") || "";
    const text = raw.trim().replace(/\s+/g, " ").slice(0, 40);
    let label = el.tagName.toLowerCase();
    if (id) label += `[${id}]`;
    if (text) label += ` "${text}"`;
    return label;
  };

  const isHidden = (el: BrowserElement): boolean => {
    for (
      let node: BrowserElement | null = el;
      node && node !== doc.documentElement;
      node = node.parentElement
    ) {
      const style = getStyle(node);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        Number(style.opacity) === 0
      )
        return true;
    }
    return false;
  };

  const isVisible = (el: BrowserElement): boolean => {
    if (isHidden(el)) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const hasScrollableX = (
    el: BrowserElement,
    requireInViewport: boolean,
  ): boolean => {
    for (
      let node = el.parentElement;
      node && node !== doc.documentElement;
      node = node.parentElement
    ) {
      const style = getStyle(node);
      if (
        (style.overflowX === "auto" || style.overflowX === "scroll") &&
        node.scrollWidth > node.clientWidth + 2 &&
        (!requireInViewport ||
          node.getBoundingClientRect().right <= win.innerWidth + 2)
      )
        return true;
    }
    return false;
  };

  const paintedRect = (
    el: BrowserElement,
    rect: BrowserRect,
  ): BrowserRect | undefined => {
    let left = rect.left;
    let right = rect.right;
    let top = rect.top;
    let bottom = rect.bottom;
    for (
      let node = el.parentElement;
      node && node !== doc.documentElement;
      node = node.parentElement
    ) {
      const style = getStyle(node);
      const box = node.getBoundingClientRect();
      if (style.overflowX === "hidden" || style.overflowX === "clip") {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (style.overflowY === "hidden" || style.overflowY === "clip") {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
      if (right <= left || bottom <= top) return undefined;
    }
    return {
      left,
      right,
      top,
      bottom,
      width: right - left,
      height: bottom - top,
    };
  };

  // Off-canvas drawers, menus, marquees and skip links are positioned or moved on purpose; content
  // inside a sideways-scrolling box may run past the screen edge.
  const isTucked = (el: BrowserElement, scrolling: boolean): boolean => {
    for (
      let node: BrowserElement | null = el;
      node && node !== doc.body;
      node = node.parentElement
    ) {
      const style = getStyle(node);
      if (
        style.position === "fixed" ||
        style.position === "absolute" ||
        style.position === "sticky" ||
        style.transform !== "none"
      )
        return true;
      if (scrolling && node !== el && style.overflowX !== "visible")
        return true;
    }
    return false;
  };

  const checkSvgOverflow = () => {
    const hasOverflow = [...doc.querySelectorAll("svg")].some((svg) => {
      if (svg.parentElement?.closest("svg") || isHidden(svg)) return false;
      const svgStyle = getStyle(svg);
      if (svgStyle.position === "fixed") return false;
      const rawRect = svg.getBoundingClientRect();
      if (rawRect.width <= 0 || rawRect.height <= 0) return false;
      if (hasScrollableX(svg, false)) return false;
      const rect = paintedRect(svg, rawRect);
      if (!rect) return false;
      let seekContainingBlock = svgStyle.position === "absolute";
      let scrollsY = false;
      for (
        let node = svg.parentElement;
        node && node !== doc.documentElement;
        node = node.parentElement
      ) {
        const style = getStyle(node);
        if (
          (style.overflowY === "auto" || style.overflowY === "scroll") &&
          node.scrollHeight > node.clientHeight + 2
        )
          scrollsY = true;
        if (seekContainingBlock) {
          if (style.position === "static" && style.transform === "none")
            continue;
          seekContainingBlock = false;
        }
        if (
          node.tagName.toLowerCase() !== "body" &&
          style.display !== "inline" &&
          style.display !== "contents"
        ) {
          const box = node.getBoundingClientRect();
          if (box.width > 0) {
            if (rect.right > box.right + 4 || rect.left < box.left - 4)
              return true;
            if (
              !scrollsY &&
              box.height > 0 &&
              (rect.bottom > box.bottom + 4 || rect.top < box.top - 4)
            )
              return true;
          }
        }
        if (style.position === "fixed" || style.position === "absolute") break;
      }
      return false;
    });
    if (hasOverflow)
      add("svg overflow", "an SVG extends past its container bounds");
  };

  const checkClippedMobile = () => {
    if (win.innerWidth > mobileMaxWidth) return;
    const clipped = [
      ...doc.querySelectorAll(
        "button, h1, h2, h3, h4, h5, h6, [role=heading], select, input, textarea, [role=button], [role=combobox]",
      ),
    ].some((el) => {
      const rawRect = el.getBoundingClientRect();
      if (rawRect.width <= 1 && rawRect.height <= 1) return false;
      if (rawRect.width === 0 || rawRect.height === 0) return false;
      if (isHidden(el) || hasScrollableX(el, true)) return false;
      const rect = paintedRect(el, rawRect);
      if (!rect) return false;
      for (
        let node: BrowserElement | null = el;
        node && node !== doc.documentElement;
        node = node.parentElement
      ) {
        const style = getStyle(node);
        if (
          style.position === "fixed" ||
          style.position === "absolute" ||
          style.transform !== "none"
        ) {
          const box = node.getBoundingClientRect();
          if (
            box.right <= 0 ||
            box.left >= win.innerWidth ||
            box.bottom <= 0 ||
            (style.position === "fixed" && box.top >= win.innerHeight)
          )
            return false;
        }
      }
      if (rect.left < -2 || rect.right > win.innerWidth + 2) return true;
      const tag = el.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select")
        return false;
      const style = getStyle(el);
      return (
        el.scrollWidth > el.clientWidth + 2 &&
        rect.left + el.scrollWidth > win.innerWidth + 2 &&
        style.textOverflow !== "ellipsis" &&
        style.overflowX === "visible"
      );
    });
    if (clipped)
      add(
        "clipped mobile",
        "a visible control or heading extends past the phone viewport",
      );
  };

  const checkTextLayout = (visibleAll: BrowserElement[]) => {
    const texts = visibleAll
      .filter((el) => {
        if (isTucked(el, false)) return false;
        for (const node of el.childNodes) {
          if (node.nodeType === 3 && (node.textContent?.trim().length ?? 0) > 1)
            return true;
        }
        return false;
      })
      .slice(0, 400);

    for (const el of texts) {
      const rect = el.getBoundingClientRect();
      if (
        (rect.right <= 0 ||
          rect.left >= win.innerWidth - 1 ||
          rect.left < -2 ||
          rect.right > win.innerWidth + 2) &&
        !isTucked(el, true)
      )
        add("off screen", `${describeEl(el)} runs past the edge of the screen`);
    }

    for (let i = 0; i < texts.length; i++) {
      const first = texts[i];
      if (!first) continue;
      // Line boxes, so two inline runs wrapping across the same lines do not count.
      const boxesA = [...first.getClientRects()];
      for (let j = i + 1; j < texts.length; j++) {
        const second = texts[j];
        if (!second || first.contains(second) || second.contains(first))
          continue;
        const hit = [...second.getClientRects()].some((b) =>
          boxesA.some((a) => {
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            return (
              w > 0 &&
              h > 0 &&
              w * h > 0.25 * Math.min(a.width * a.height, b.width * b.height)
            );
          }),
        );
        if (hit)
          add("overlap", `${describeEl(first)} overlaps ${describeEl(second)}`);
      }
    }
  };

  const checkControlSpill = (visibleAll: BrowserElement[]) => {
    const isBoxed = (el: BrowserElement): boolean => {
      const style = getStyle(el);
      return (
        (style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
          style.backgroundColor !== "transparent") ||
        Number.parseFloat(style.borderTopWidth) > 0 ||
        Number.parseFloat(style.borderLeftWidth) > 0
      );
    };
    const controls = visibleAll.filter(
      (el) =>
        el.matches(
          "button, input, select, textarea, [role=button], [role=combobox]",
        ) && !isTucked(el, false),
    );
    for (const el of controls) {
      let box = el.parentElement;
      while (box && box !== doc.body && !isBoxed(box)) box = box.parentElement;
      if (!box || box === doc.body || getStyle(box).overflow !== "visible")
        continue;
      const rect = el.getBoundingClientRect();
      const bounds = box.getBoundingClientRect();
      if (
        rect.left < bounds.left - 2 ||
        rect.right > bounds.right + 2 ||
        rect.bottom > bounds.bottom + 2
      )
        add(
          "spills out",
          `${describeEl(el)} extends outside ${describeEl(box)}`,
        );
    }
  };

  const checkNavigation = () => {
    const navs = [...doc.querySelectorAll("nav, [role=navigation]")].filter(
      isVisible,
    );
    navs.sort(
      (a, b) =>
        [...b.querySelectorAll("a")].length -
        [...a.querySelectorAll("a")].length,
    );
    const mainNav = navs[0];
    if (!mainNav) return;

    // A link counts as shown when a click at its centre lands on it, so a box that clips it or a
    // layer over it hides it. Links off the screen, such as in a closed drawer, are left out.
    const navLinks = [...mainNav.querySelectorAll("a")].filter(isVisible);
    const onScreen = navLinks.filter((anchor) => {
      const rect = anchor.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      return x >= 0 && x < win.innerWidth && y >= 0 && y < win.innerHeight;
    });
    const shown = onScreen.filter((anchor) =>
      [...anchor.getClientRects()].some((rect) =>
        anchor.contains(
          doc.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          ),
        ),
      ),
    );
    if (onScreen.length >= 2 && shown.length < 2) {
      let why = "";
      if (getStyle(mainNav).position === "fixed") {
        for (
          let node = mainNav.parentElement;
          node && node !== doc.documentElement;
          node = node.parentElement
        ) {
          const style = getStyle(node);
          const trapProps: [string, string][] = [
            ["backdrop-filter", style.backdropFilter],
            ["filter", style.filter],
            ["transform", style.transform],
            ["perspective", style.perspective],
            ["contain", style.contain],
            ["will-change", style.willChange],
          ];
          const traps: string[] = [];
          for (const [prop, val] of trapProps) {
            if (val && val !== "none" && val !== "auto" && val !== "normal")
              traps.push(`${prop}: ${val}`);
          }
          if (traps.length > 0) {
            let cls = "";
            if (typeof node.className === "string" && node.className.trim())
              cls = `.${node.className.trim().split(/ +/).join(".")}`;
            why = `; it is position: fixed inside ${node.tagName.toLowerCase()}${cls}, whose ${traps.join(", ")} makes that element the box it is placed and sized in, so keep those off the navigation's ancestors`;
            break;
          }
        }
      }
      add(
        "navigation",
        `${describeEl(mainNav)} shows ${shown.length} of its ${onScreen.length} links on screen; it is ${Math.round(mainNav.getBoundingClientRect().height)}px tall${why}`,
      );
    }

    if (win.innerWidth >= 1024 && getStyle(mainNav).position !== "fixed") {
      const heading = [...doc.querySelectorAll("main h1, h1")].find(isVisible);
      if (heading) {
        const navRect = mainNav.getBoundingClientRect();
        const headingRect = heading.getBoundingClientRect();
        if (navRect.top > headingRect.bottom)
          add(
            "navigation",
            `${describeEl(mainNav)} starts below the page heading ${describeEl(heading)}`,
          );
      }
    }
  };

  if (doc.body.innerText.trim().length === 0)
    add("blank", "the page shows no text");

  if (doc.documentElement.scrollWidth > win.innerWidth + 1)
    add("scroll", "content is wider than the screen");

  checkSvgOverflow();
  checkClippedMobile();
  const visibleAll = [...doc.body.querySelectorAll("*")].filter(isVisible);
  checkTextLayout(visibleAll);
  checkControlSpill(visibleAll);
  checkNavigation();

  // Inline SVG <a href="..."> exposes href as SVGAnimatedString ({ baseVal }), not a string.
  const links = [...doc.querySelectorAll("a[href]")]
    .map((anchor) => {
      let href = "";
      if (typeof anchor.href === "string") href = anchor.href;
      else if (anchor.href) href = anchor.href.baseVal;
      return new URL(href, loc.href);
    })
    .filter((url) => url.origin === loc.origin)
    .map((url) => url.pathname + url.hash);

  const scriptChars = [...doc.querySelectorAll("script")].reduce(
    (total, script) => {
      if (script.type) {
        const kind = script.type.trim();
        if (
          kind &&
          !/^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|module)$/i.test(
            kind,
          )
        )
          return total;
      }
      if (!script.textContent) return total;
      return total + script.textContent.length;
    },
    0,
  );

  return { findings, links, scriptChars };
}

export function pageFactsScript(): string {
  return `(${collectPageFacts.toString()})(document, window, location, getComputedStyle, ${MOBILE_CLIP_MAX_WIDTH})`;
}

// A command's output when it failed, cut to the end where the failure is, or undefined when it
// passed.
export async function failedCommand(
  command: string[],
  env: Record<string, string> = {},
): Promise<string | undefined> {
  const step = Bun.spawn(command, {
    env: Object.assign({}, process.env, env),
    stdout: "pipe",
    stderr: "pipe",
  });
  const output =
    (await new Response(step.stdout).text()) +
    (await new Response(step.stderr).text());
  if ((await step.exited) === 0) return undefined;
  return output.slice(-3000);
}

// One of the project's own package.json scripts.
export const failedScript = (script: string) =>
  failedCommand(["bun", "run", script]);

/**
 * The interface requirements (IR-n) the requirements list that a design's DESIGN.md never names. A
 * design made without a requirements document, or from one with no interface requirements, has
 * none to cover.
 */
export function uncoveredRequirements(
  requirements: string | undefined,
  design: string,
): string[] {
  const section = requirements
    ?.split(/^## Interface requirements/m)[1]
    ?.split(/^## /m)[0];
  const ids = [...new Set(section?.match(/\bIR-\d+\b/g))];
  return ids.filter((id) => !new RegExp(`\\b${id}\\b`).test(design));
}
