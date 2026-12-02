export const MAX_MOCKUP_SCRIPT_CHARS = 14_000;
export const MOBILE_CLIP_MAX_WIDTH = 420;

// Evaluated in the browser page.
// Inline SVG <a href="..."> exposes href as SVGAnimatedString ({ baseVal }), not a string.
export const PAGE_FACTS_SCRIPT = `({
  text: document.body.innerText.trim().length,
  overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  links: [...document.querySelectorAll("a[href]")]
    .map((a) => new URL(typeof a.href === "string" ? a.href : a.href.baseVal, location.href))
    .filter((url) => url.origin === location.origin)
    .map((url) => url.pathname + url.hash),
  svgOverflow: [...document.querySelectorAll("svg")].some((svg) => {
    if (svg.parentElement && svg.parentElement.closest("svg")) return false;
    const csSvg = getComputedStyle(svg);
    if (csSvg.display === "none" || csSvg.visibility === "hidden" || Number(csSvg.opacity) === 0) return false;
    const sr = svg.getBoundingClientRect();
    if (sr.width <= 0 || sr.height <= 0) return false;
    let overflows = false;
    let outOfFlow = csSvg.position === "fixed";
    let seekAbs = csSvg.position === "absolute";
    let scrolledY = false;
    for (let a = svg.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
      if ((cs.overflowX === "auto" || cs.overflowX === "scroll") && a.scrollWidth > a.clientWidth + 2) return false;
      const br = a.getBoundingClientRect();
      const clipX = cs.overflowX === "hidden" || cs.overflowX === "clip";
      const clipY = cs.overflowY === "hidden" || cs.overflowY === "clip";
      if (clipX && (br.width <= 0 || sr.left >= br.right || sr.right <= br.left)) return false;
      if (clipY && (br.height <= 0 || sr.top >= br.bottom || sr.bottom <= br.top)) return false;
      if ((cs.overflowY === "auto" || cs.overflowY === "scroll") && a.scrollHeight > a.clientHeight + 2) scrolledY = true;
      if (seekAbs) {
        if (cs.position === "static" && cs.transform === "none") continue;
        seekAbs = false;
      }
      if (outOfFlow || a === document.body || cs.display === "inline" || cs.display === "contents") continue;
      if (br.width > 0) {
        if (sr.right > br.right + 4 || sr.left < br.left - 4) overflows = true;
        if (!scrolledY && br.height > 0 && (sr.bottom > br.bottom + 4 || sr.top < br.top - 4)) overflows = true;
      }
      if (cs.position === "fixed" || cs.position === "absolute") outOfFlow = true;
    }
    return overflows;
  }),
  clippedMobile: window.innerWidth <= ${MOBILE_CLIP_MAX_WIDTH} && [...document.querySelectorAll(
    "button, h1, h2, h3, h4, h5, h6, [role=heading], select, input, textarea, [role=button], [role=combobox]",
  )].some((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || (r.width <= 1 && r.height <= 1)) return false;
    const csEl = getComputedStyle(el);
    for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) return false;
      if (a !== el) {
        const clipX = cs.overflowX === "hidden" || cs.overflowX === "clip";
        const clipY = cs.overflowY === "hidden" || cs.overflowY === "clip";
        if (clipX || clipY) {
          const ar = a.getBoundingClientRect();
          if (clipX && (ar.width <= 0 || r.left >= ar.right || r.right <= ar.left)) return false;
          if (clipY && (ar.height <= 0 || r.top >= ar.bottom || r.bottom <= ar.top)) return false;
        }
      }
      if (a !== el && (cs.overflowX === "auto" || cs.overflowX === "scroll")) {
        const ar = a.getBoundingClientRect();
        if (ar.right <= window.innerWidth + 2 && a.scrollWidth > a.clientWidth + 2) return false;
      }
      if (cs.position === "fixed" || cs.position === "absolute" || cs.transform !== "none") {
        const ar = a.getBoundingClientRect();
        if (
          ar.right <= 0 ||
          ar.left >= window.innerWidth ||
          ar.bottom <= 0 ||
          (cs.position === "fixed" && ar.top >= window.innerHeight)
        ) return false;
      }
    }
    if (r.left < -2 || r.right > window.innerWidth + 2) return true;
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return false;
    return (
      el.scrollWidth > el.clientWidth + 2 &&
      r.left + el.scrollWidth > window.innerWidth + 2 &&
      csEl.textOverflow !== "ellipsis" &&
      csEl.overflowX !== "hidden" &&
      csEl.overflowX !== "clip" &&
      csEl.overflowX !== "auto" &&
      csEl.overflowX !== "scroll"
    );
  }),
  scriptChars: [...document.querySelectorAll("script")].reduce(
    (n, s) => {
      if (s.type && !/^(?:(?:text|application)\\/(?:x-)?(?:java|ecma)script|module)$/i.test(s.type.trim())) return n;
      if (!s.textContent) return n;
      return n + s.textContent.length;
    },
    0,
  ),
})`;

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
