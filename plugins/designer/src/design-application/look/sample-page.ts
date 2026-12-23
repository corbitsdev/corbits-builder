import { text } from "../text.ts";
import {
  fontSheetsOf,
  overrideCss,
  type DesignNotes,
  type Look,
} from "@corbits-builder/schemas/theme-tokens";

const { sample } = text;
const { step } = sample;
const TILES = step.tiles.map((label, at) => ({ label, n: String(at + 1) }));
const CHART_BARS = [40, 65, 50, 85, 70, 95];

// A design may set extra tokens, such as on-field for marks on a colored page or a chart color.
// Each var() falls back to a token every design sets, so one page draws all six designs.
// The quick design cards are small, so this page draws the parts of a page and no words.
export const LOOK_SAMPLE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${sample.title}</title>
<style>
  * { box-sizing: border-box; }
  /* Every size is in rem. A rem follows the smaller of the frame's width and height against a
     70 x 33 rem page, so the sample fits any preview without wrapping. */
  html { font-size: min(100vw / 70, 100vh / 33); }
  :root { --tint: var(--chart, var(--tile-1, var(--primary))); }
  body { display: flex; flex-direction: column; margin: 0; height: 100vh; overflow: hidden; background: var(--scene-top, var(--background)); color: var(--on-field, var(--foreground)); font-family: var(--font-sans); }
  i { display: block; height: 0.5rem; background: var(--on-field-muted, var(--muted-foreground)); }
  nav { display: flex; flex: 0 0 6.5rem; align-items: center; gap: 3rem; padding: 0 3rem; background: var(--glass, var(--nav)); border-bottom: 0.25rem solid var(--field-line, var(--border)); backdrop-filter: blur(var(--material-blur, 0)) saturate(var(--material-saturation, 1)); }
  /* A logo is a dot in a design that rounds its corners at all, and a square in one that does not. */
  .logo { width: 2.25rem; height: 2.25rem; border-radius: calc(var(--radius-sm) * 100); background: var(--on-field, var(--foreground)); }
  .links { display: flex; align-self: stretch; gap: 3rem; }
  .links span { display: flex; align-items: center; border-block: 0.375rem solid transparent; }
  .links span:first-child { border-bottom-color: var(--field-action, var(--primary)); }
  .links i { width: 5.5rem; }
  .links span:first-child i { width: 6rem; background: var(--on-field, var(--foreground)); }
  .avatar { margin-left: auto; width: 3rem; height: 3rem; border-radius: 50%; background: var(--border); }
  main { display: flex; flex: 1; align-items: center; gap: 4rem; min-height: 0; padding: 0 3rem; }
  .intro { display: flex; flex: 1; flex-direction: column; gap: 1rem; min-width: 0; }
  .eyebrow { width: 8rem; height: 0.375rem; background: var(--scene-counter, var(--on-field-muted, var(--muted-foreground))); }
  h1 { margin: 0 0 0.5rem; font-family: var(--font-display); font-size: 5rem; font-weight: var(--font-weight-heading, bold); line-height: var(--line-height-heading, 1.1); }
  .long { width: 27.5rem; }
  .short { width: 20.5rem; }
  .actions { display: flex; gap: 1.25rem; margin-top: 1.5rem; }
  .actions span { display: flex; align-items: center; justify-content: center; height: 4.25rem; border-width: 0.25rem; border-style: solid; border-radius: var(--radius-control, var(--radius)); }
  .actions i { height: 0.75rem; }
  .primary { width: 12rem; border-color: var(--field-action, var(--primary)); background: var(--field-action, var(--primary)); }
  .primary i { width: 6rem; background: var(--on-field-action, var(--primary-foreground)); }
  .secondary { width: 10rem; border-color: var(--field-line, var(--border)); }
  .secondary i { width: 4.5rem; background: var(--on-field, var(--foreground)); }
  .card { display: flex; flex: 0 0 30rem; flex-direction: column; height: 21rem; overflow: hidden; background: var(--material-fill, var(--card)); border: var(--material-rim, 1px solid var(--border)); border-radius: var(--radius); backdrop-filter: blur(var(--material-blur, 0)) saturate(var(--material-saturation, 1)); box-shadow: var(--material-highlight, 0 0 #0000), var(--material-elevation, 0 0 #0000); }
  .picture { position: relative; flex: 0 0 12.5rem; overflow: hidden; background: color-mix(in srgb, var(--tint) 30%, var(--card)); }
  .picture b { position: absolute; border-radius: 50%; background: color-mix(in srgb, var(--tint) 50%, var(--card)); }
  .hill { left: -2rem; bottom: -6rem; width: 24rem; height: 11rem; }
  .sun { top: -1.5rem; right: -1.5rem; width: 7.5rem; height: 7.5rem; }
  .body { display: flex; flex: 1; flex-direction: column; justify-content: center; gap: 1.25rem; padding: 0 2rem; }
  .body i { width: 11rem; height: 0.375rem; background: var(--muted-foreground); }
  .body .strong { width: 16.5rem; height: 0.75rem; background: var(--foreground); }
  .row { display: flex; align-items: center; justify-content: space-between; }
  .row i:first-child { width: 7rem; }
  .row .strong { width: 3.5rem; }
</style>
</head>
<body>
<nav>
  <b class="logo"></b>
  <span class="links"><span><i></i></span><span><i></i></span><span><i></i></span></span>
  <b class="avatar"></b>
</nav>
<main>
  <div class="intro">
    <i class="eyebrow"></i>
    <h1>${sample.title}</h1>
    <i class="long"></i>
    <i class="short"></i>
    <div class="actions">
      <span class="primary"><i></i></span>
      <span class="secondary"><i></i></span>
    </div>
  </div>
  <section class="card">
    <div class="picture"><b class="hill"></b><b class="sun"></b></div>
    <div class="body">
      <i class="strong"></i>
      <i></i>
      <span class="row"><i></i><i class="strong"></i></span>
    </div>
  </section>
</main>
</body>
</html>
`;

// A guided step's preview is large, so this page shows its words in the fonts, colors and corners.
export const STEP_SAMPLE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${step.title}</title>
<style>
  * { box-sizing: border-box; }
  /* Every size is in rem. A rem follows the smaller of the frame's width and height against a
     70 x 33 rem page, so the sample fits any preview without wrapping. */
  html { font-size: min(100vw / 70, 100vh / 33); }
  /* Text never sits on a scene. The scene shows only through the glass of the bar and the card. */
  body { display: flex; flex-direction: column; margin: 0; height: 100vh; overflow: hidden; background: var(--background); color: var(--on-field, var(--foreground)); font-family: var(--font-sans); font-size: var(--font-size-body, 1.625rem); font-weight: var(--font-weight-body, 400); line-height: var(--line-height-body, 1.4); }
  nav { display: flex; flex: 0 0 6.5rem; align-items: center; gap: var(--space-12, 3rem); padding: 0 var(--space-12, 3rem); background: color-mix(in srgb, var(--glass, var(--nav)) 65%, var(--scene-top, var(--nav))); border-bottom: 1px solid var(--field-line, var(--border)); backdrop-filter: blur(var(--material-blur, 0)) saturate(var(--material-saturation, 1)); box-shadow: var(--material-highlight, 0 0 #0000), var(--material-elevation, 0 0 #0000); }
  nav strong { display: flex; align-items: center; gap: var(--space-4, 1rem); font-family: var(--font-display); font-size: 1.875rem; }
  nav strong::before { content: ""; width: 2.25rem; height: 2.25rem; border-radius: var(--radius-sm); background: var(--on-field, var(--foreground)); }
  .tabs { display: flex; align-items: center; align-self: center; gap: max(0.5rem, var(--space-2, 0.5rem)); padding: max(0.375rem, var(--space-1, 0.375rem)); border-radius: var(--radius); background: var(--segmented-track, transparent); }
  .tabs span { display: flex; align-items: center; padding: max(0.5rem, var(--space-2, 0.5rem)) max(1.125rem, var(--space-4, 1rem)); border-radius: var(--radius-sm); line-height: 1.2; white-space: nowrap; color: var(--on-field-muted, var(--muted-foreground)); transition: color var(--duration-micro, 150ms) var(--ease-out); }
  .tabs span:first-child { color: var(--on-field, var(--foreground)); font-weight: var(--font-weight-emphasis, 600); background: var(--segmented-thumb, transparent); box-shadow: inset 0 -0.1875rem 0 var(--field-action, var(--primary)); }
  nav a { margin-left: auto; color: var(--field-action, var(--primary)); font-weight: var(--font-weight-emphasis, 600); }
  main { display: flex; flex: 1; align-items: center; gap: var(--space-16, 4rem); min-height: 0; padding: var(--space-4, 1rem) var(--space-12, 3rem); }
  .intro { display: flex; flex: 1; flex-direction: column; gap: var(--space-3, 0.75rem); min-width: 0; }
  .eyebrow { margin: 0; color: var(--scene-counter, var(--on-field-muted, var(--muted-foreground))); font-size: 1.125rem; text-transform: uppercase; letter-spacing: 0.08em; }
  h1, h2 { margin: 0; font-family: var(--font-display); font-weight: var(--font-weight-heading, bold); }
  h1 { font-size: var(--font-size-display, 3.25rem); line-height: var(--line-height-heading, 1.05); }
  h2 { font-size: 2.125rem; line-height: var(--line-height-heading, 1.2); }
  .intro p { margin: 0; color: var(--on-field-muted, var(--muted-foreground)); }
  .actions { display: flex; gap: var(--space-4, 1.25rem); }
  button { flex: none; padding: var(--space-4, 1rem) var(--space-8, 2rem); border-radius: var(--radius-control, var(--radius)); font: inherit; font-weight: var(--font-weight-emphasis, 600); transition: background var(--duration-standard, 200ms) var(--ease-in-out); }
  .primary { border: 1px solid var(--field-action, var(--primary)); background: var(--field-action, var(--primary)); color: var(--on-field-action, var(--primary-foreground)); }
  .secondary { border: 1px solid var(--field-line, var(--border)); background: var(--card); color: var(--foreground); }
  .tiles { display: flex; gap: var(--space-3, 0.75rem); }
  .tiles span { flex: 1; padding: var(--space-1, 0.375rem) var(--space-3, 0.75rem); border: 1px solid var(--border); border-radius: var(--radius-sm); font-size: 1.125rem; font-weight: var(--font-weight-emphasis, 600); }
  ${TILES.map(({ n }) => `.tile-${n} { background: var(--tile-${n}, var(--card)); color: var(--on-tile-${n}, var(--foreground)); }`).join("\n  ")}
  .card { display: flex; flex: 0 0 31rem; flex-direction: column; overflow: hidden; color: var(--foreground); background: color-mix(in srgb, var(--material-fill, var(--card)) 70%, var(--scene-bottom, var(--card))); border: var(--material-rim, 1px solid var(--border)); border-radius: var(--radius-lg, var(--radius)); backdrop-filter: blur(var(--material-blur, 0)) saturate(var(--material-saturation, 1)); box-shadow: var(--material-highlight, 0 0 #0000), var(--shadow-card, 0 0 #0000); transition: box-shadow var(--duration-large, 300ms) var(--ease-out); }
  .chart { display: flex; align-items: flex-end; gap: var(--space-3, 0.75rem); height: 5rem; padding: var(--space-3, 0.75rem) var(--space-8, 2rem) 0; background: color-mix(in srgb, var(--accent) 50%, var(--card)); }
  .chart span { flex: 1; border-radius: var(--radius-sm) var(--radius-sm) 0 0; background: var(--chart, var(--primary)); }
  .body { display: flex; flex-direction: column; gap: var(--space-3, 0.75rem); padding: var(--space-6, 1.5rem) var(--space-8, 2rem); }
  .card p { margin: 0; color: var(--muted-foreground); }
  input { padding: var(--space-3, 0.75rem) var(--space-4, 1rem); border: 1px solid var(--border); border-radius: var(--radius-control, var(--radius-sm)); background: var(--card); color: var(--foreground); font: inherit; }
  input::placeholder { color: var(--muted-foreground); }
  .badges { display: flex; gap: var(--space-3, 0.75rem); }
  .badge { padding: var(--space-1, 0.375rem) var(--space-3, 0.75rem); border-radius: var(--radius-sm); font-size: 1.125rem; font-weight: var(--font-weight-emphasis, 600); white-space: nowrap; }
  .good { background: var(--success); color: var(--success-foreground); }
  .attention { background: var(--warning); color: var(--warning-foreground); }
  .failed { color: var(--danger-foreground, var(--warning-foreground)); }
</style>
</head>
<body>
<nav>
  <strong>${step.mark}</strong>
  <span class="tabs">${step.links.map((link) => `<span>${link}</span>`).join("")}</span>
  <a href="#">${step.link}</a>
</nav>
<main>
  <div class="intro">
    <p class="eyebrow">${step.eyebrow}</p>
    <h1>${step.title}</h1>
    <p>${step.body}</p>
    <div class="actions">
      <button type="button" class="primary">${step.primary}</button>
      <button type="button" class="secondary">${step.secondary}</button>
    </div>
    <div class="tiles">${TILES.map(({ label, n }) => `<span class="tile-${n}">${label}</span>`).join("")}</div>
  </div>
  <section class="card">
    <div class="chart">${CHART_BARS.map((height) => `<span style="height: ${String(height)}%"></span>`).join("")}</div>
    <div class="body">
      <h2>${step.card}</h2>
      <p>${step.muted}</p>
      <input type="text" aria-label="${step.field}" placeholder="${step.field}">
      <div class="badges">
        <span class="badge good">${step.good}</span>
        <span class="badge attention">${step.attention}</span>
        <span class="badge failed">${step.failed}</span>
      </div>
    </div>
  </section>
</main>
</body>
</html>
`;

const HEAD_END = /<\/head\s*>/i;
const HTML_TAG = /<html(\s[^>]*)?>/i;
const CLASS_ATTR = /\bclass=(["'])([^"']*)\1/i;

// Markup goes last in the head, so it overrides every rule the page sets there.
function intoHead(page: string, markup: string): string {
  return page.replace(HEAD_END, (tag) => `${markup}${tag}`);
}

function withHtmlClass(page: string, name: string): string {
  return page.replace(HTML_TAG, (_tag, attrs: string | undefined) => {
    if (attrs === undefined) return `<html class="${name}">`;
    if (CLASS_ATTR.test(attrs)) {
      const updated = attrs.replace(
        CLASS_ATTR,
        (match, quote: string, existing: string) => {
          const classes = existing.trim().split(/\s+/).filter(Boolean);
          if (classes.includes(name)) return match;
          return `class=${quote}${[...classes, name].join(" ")}${quote}`;
        },
      );
      return `<html${updated}>`;
    }
    return `<html${attrs} class="${name}">`;
  });
}

function pageWithLook(page: string, look: Look): string {
  const styled = intoHead(page, `<style>${overrideCss(look)}</style>`);
  const sheets = fontSheetsOf([look.light, look.dark]);
  if (sheets.length === 0) return styled;
  const links = sheets
    .map(
      (sheet) =>
        `<link rel="stylesheet" href="${sheet.replaceAll("&", "&amp;")}" />`,
    )
    .join("");
  return intoHead(styled, links);
}

// The root class that the light and dark switch of a page sets opens a design in its home scheme.
// Setting it directly on <html> works inside sandboxed iframes that block scripts. A design that
// states no home scheme opens in light mode.
export function pageInQuickDesign(
  page: string,
  { look, home }: { look: Look; home?: DesignNotes["home"] | undefined },
): string {
  const styled = pageWithLook(page, look);
  if (home === undefined) return styled;
  return withHtmlClass(styled, home);
}
