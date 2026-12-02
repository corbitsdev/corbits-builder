export const STATIC_QUIET_MS = 50;
export const LIVE_QUIET_MS = 1_500;

// Evaluated in the browser page to collect text, horizontal overflow, and same-origin links.
// Inline SVG <a href="..."> exposes href as SVGAnimatedString ({ baseVal }), not a string.
export const PAGE_FACTS_SCRIPT = `({
  text: document.body.innerText.trim().length,
  overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  links: [...document.querySelectorAll("a[href]")]
    .map((a) => new URL(typeof a.href === "string" ? a.href : a.href.baseVal, location.href))
    .filter((url) => url.origin === location.origin)
    .map((url) => url.pathname + url.hash),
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

export function quietSettleMs(isStatic: boolean): number {
  if (isStatic) return STATIC_QUIET_MS;
  return LIVE_QUIET_MS;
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
