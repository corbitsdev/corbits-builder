// Matches apps/web/public/mockup-frame.html CSP so mockups and apps can load Google Fonts.
export const ALLOWED_FONT_ORIGINS = new Set([
  "https://fonts.googleapis.com",
  "https://fonts.gstatic.com",
]);
export const MAX_MOCKUP_SCRIPT_CHARS = 14_000;
export const MOBILE_CLIP_MAX_WIDTH = 420;

export function isAllowedFontUrl(requestUrl: string): boolean {
  try {
    return ALLOWED_FONT_ORIGINS.has(new URL(requestUrl).origin);
  } catch {
    return false;
  }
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
  display: string;
  visibility: string;
  opacity: string;
  overflowX: string;
  overflowY: string;
  position: string;
  transform: string;
  textOverflow: string;
}

interface BrowserElement {
  tagName: string;
  parentElement: BrowserElement | null;
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
  href?: string | { baseVal: string };
  type?: string;
  textContent: string | null;
  closest(selector: string): BrowserElement | null;
  getBoundingClientRect(): BrowserRect;
}

interface BrowserDocument {
  body: { innerText: string };
  documentElement: BrowserElement;
  querySelectorAll(selector: string): Iterable<BrowserElement>;
}

// Evaluated inside headless Chrome via toString() so the browser check stays typechecked and readable.
function collectPageFacts(
  doc: BrowserDocument,
  win: { innerWidth: number; innerHeight: number },
  loc: { href: string; origin: string },
  getStyle: (el: BrowserElement) => BrowserStyle,
  mobileMaxWidth: number,
) {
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

  const svgOverflow = [...doc.querySelectorAll("svg")].some((svg) => {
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
        if (style.position === "static" && style.transform === "none") continue;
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

  const clippedMobile =
    win.innerWidth <= mobileMaxWidth &&
    [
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

  return {
    text: doc.body.innerText.trim().length,
    overflow: doc.documentElement.scrollWidth > win.innerWidth + 1,
    links,
    svgOverflow,
    clippedMobile,
    scriptChars,
  };
}

export const PAGE_FACTS_SCRIPT = `(${collectPageFacts.toString()})(document, window, location, getComputedStyle, ${MOBILE_CLIP_MAX_WIDTH})`;

// The mockup's script routes #/screen/state and wires these hooks; anything else does nothing.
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
  const hooks = "[data-open],[data-close],[data-toast],[data-theme-toggle],[data-menu-toggle],[aria-pressed],[role=tab]";
  for (const button of document.querySelectorAll("button:not([disabled])"))
    if (!button.matches(hooks) && !button.closest("a[href]") && !(button.type === "submit" && button.closest("form[method=dialog]")))
      dead.push(name(button) + " does nothing: give it data-open, data-close, data-toast, aria-pressed or role=tab, or make it a link");
  return [...new Set(dead)];
})()`;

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
  return (await step.exited) === 0 ? undefined : output.slice(-3000);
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
