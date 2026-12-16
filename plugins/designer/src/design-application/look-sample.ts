import type { Look } from "@corbits-builder/schemas/theme-tokens";
import { text } from "./definition.ts";

const { sample } = text;
const { step } = sample;
const STATUS_CLASS = { done: "ok", review: "wa", blocked: "no" } as const;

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

/** The page size the step sample is drawn at. A step scales the whole page to its frame. */
export const STEP_SAMPLE_SIZE = { width: 920, height: 460 } as const;

// An opaque fill is a six-digit hex, or eight digits ending in ff. Anything else may let the
// backdrop through.
const OPAQUE_FILL = /^#(?:[0-9a-f]{6}|[0-9a-f]{6}ff)$/i;
const SCHEMES = ["light", "dark"] as const;

/**
 * The look with no blur in a scheme whose card fill is opaque. A blur behind an opaque card shows
 * nothing, and can draw past the card's corners as a grey box.
 */
export function withoutHiddenBlur(look: Look): Look {
  const shown = { light: { ...look.light }, dark: { ...look.dark } };
  for (const scheme of SCHEMES) {
    const fill = look[scheme]["material-fill"];
    if (fill !== undefined && !OPAQUE_FILL.test(fill)) continue;
    shown[scheme]["material-blur"] = "0px";
    shown[scheme]["material-saturation"] = "1";
  }
  return shown;
}

const TREND =
  "M0 46 L25 40 L50 44 L75 28 L100 34 L125 18 L150 24 L175 10 L200 14";

// A guided step's preview is large, so this page shows the look on a whole product: one app in a
// desktop window and on a phone. Every row, tile and card has a set size and every line of text
// stays on one line, so a look changes the colors, letters and corners and no row, tile or card
// moves. A badge and the time beside it are as wide as their words. Each token falls back to one made from the tokens beside it, so a look that sets only
// some of them still draws.
export const STEP_SAMPLE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${step.frame}</title>
<style>

  * { box-sizing: border-box; }
  :root { color-scheme: light; }
  :root.dark { color-scheme: dark; }
  @media (prefers-color-scheme: dark) { :root:not(.light) { color-scheme: dark; } }
  :root {
    --bg: var(--background, light-dark(#ffffff, #0b0b0c)); --fg: var(--foreground, light-dark(#171717, #ededed));
    --cd: var(--card, var(--bg)); --line: var(--border, color-mix(in srgb, var(--fg) 14%, var(--bg)));
    --mut: var(--muted-foreground, color-mix(in srgb, var(--fg) 62%, var(--bg)));
    --pri: var(--primary, var(--fg)); --on-pri: var(--primary-foreground, var(--bg));
    --field: var(--scene-top, var(--bg));
    --ink: var(--on-field, var(--fg)); --ink2: var(--on-field-muted, var(--mut));
    --act: var(--field-action, var(--pri)); --on-act: var(--on-field-action, var(--on-pri));
    --c: var(--chart, var(--pri));
    --ok-fg: var(--success-foreground, color-mix(in srgb, #16a34a 55%, var(--fg))); --ok: var(--success, color-mix(in srgb, var(--ok-fg) 15%, var(--cd)));
    --wa-fg: var(--warning-foreground, color-mix(in srgb, #d97706 55%, var(--fg))); --wa: var(--warning, color-mix(in srgb, var(--wa-fg) 15%, var(--cd)));
    --t1: var(--tile-1, color-mix(in srgb, var(--c) 20%, var(--cd)));
    --t2: var(--tile-2, color-mix(in srgb, var(--ok-fg) 16%, var(--cd)));
    --t3: var(--tile-3, color-mix(in srgb, var(--wa-fg) 18%, var(--cd)));
    --t4: var(--tile-4, color-mix(in srgb, var(--fg) 10%, var(--cd)));
    --o1: var(--on-tile-1, var(--fg)); --o2: var(--on-tile-2, var(--fg)); --o3: var(--on-tile-3, var(--fg)); --o4: var(--on-tile-4, var(--fg));
    /* Corners follow the look up to a size the boxes can hold. */
    --r: min(var(--radius, 8px), 20px); --rs: min(var(--radius-sm, 4px), 12px);
    --rc: var(--radius-control, var(--radius, 8px)); --rl: min(var(--radius-lg, var(--radius, 8px)), 24px);
    /* The look's gap, within what the row widths can take. */
    --gap: clamp(6px, var(--space-3, 12px), 16px);
    --heavy: var(--font-weight-emphasis, 600);
  }
  /* Sizes are the sample's own: a pairing changes the letters, and a size that jumped with it read as a fault. */
  body { margin: 0; overflow: hidden; background: color-mix(in srgb, var(--c) 7%, light-dark(#e9e8e4, #1a1a1c)); color: var(--ink);
    font-family: var(--font-sans, system-ui, sans-serif); font-weight: var(--font-weight-body, 400);
    font-size: 14px; line-height: clamp(1.2, var(--line-height-body, 1.5), 1.55); }
  .scene { position: absolute; top: 0; left: 0; width: ${String(STEP_SAMPLE_SIZE.width)}px; height: ${String(STEP_SAMPLE_SIZE.height)}px; overflow: hidden; }
  p, h1, h2 { margin: 0; }
  p, h1, h2, b, .t { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  h1, h2, .d { font-family: var(--font-display, var(--font-sans, system-ui, sans-serif)); font-weight: var(--font-weight-heading, 600); line-height: clamp(1, var(--line-height-heading, 1.2), 1.3); }
  h1 { font-size: 24px; } h2 { font-size: 22px; }
  .s { font-size: 0.86em; } .e { font-weight: var(--heavy); } .m { color: var(--mut); }
  .row { display: flex; align-items: center; gap: var(--gap); } .grow { flex: 1; min-width: 0; }
  .card { position: relative; isolation: isolate; color: var(--fg); background: var(--material-fill, var(--cd)); border-radius: var(--rl); box-shadow: var(--material-highlight, 0 0 #0000), var(--shadow-card, var(--material-elevation, 0 0 #0000)); }
  /* The rim is drawn over the card, not around it, so a look with a thicker rim or none moves nothing inside. */
  .card::after { content: ""; position: absolute; inset: 0; border: var(--material-rim, 1px solid var(--line)); border-radius: inherit; pointer-events: none; }
  /* The blur sits on a layer clipped to the card's corners, so none of it shows outside the card. */
  .card::before { content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; clip-path: inset(0 round var(--rl)); backdrop-filter: blur(var(--material-blur, 0)) saturate(var(--material-saturation, 1)); }
  .btn { display: flex; flex: none; align-items: center; justify-content: center; height: 34px; padding: 0 14px; border: 1px solid var(--line); border-radius: var(--rc); background: var(--cd); color: var(--fg); font-weight: var(--heavy); white-space: nowrap; }
  .btn.p { border-color: var(--act); background: var(--act); color: var(--on-act); }
  .bd { flex: none; padding: 1px 8px; border-radius: var(--rs); font-size: 0.8em; font-weight: var(--heavy); white-space: nowrap; }
  .ok { background: var(--ok); color: var(--ok-fg); } .wa { background: var(--wa); color: var(--wa-fg); }
  /* Most looks name no color for trouble, so the badge is neutral and takes a look's danger color only when it has one. */
  .no { background: color-mix(in srgb, var(--fg) 6%, var(--cd)); color: var(--danger-foreground, var(--fg)); }
  .av { display: grid; flex: none; place-items: center; width: 30px; height: 30px; border-radius: 50%; font-size: 0.78em; font-weight: var(--heavy); }
  .a1 { background: var(--t1); color: var(--o1); } .a2 { background: var(--t2); color: var(--o2); } .a3 { background: var(--t3); color: var(--o3); } .a4 { background: var(--t4); color: var(--o4); }

  .win { position: absolute; top: 34px; left: 40px; width: 640px; height: 460px; overflow: hidden; display: flex; border: 1px solid color-mix(in srgb, var(--fg) 24%, var(--bg)); border-radius: 12px; background: var(--field); box-shadow: 0 24px 60px -20px #0006; }
  aside { flex: none; width: 158px; padding: 16px 10px; background: var(--glass, var(--nav, var(--field))); border-right: 1px solid var(--line); }
  aside p { height: 32px; padding: 0 10px; border-radius: var(--rs); color: var(--ink2); line-height: 32px; }
  aside p.on { background: var(--accent, color-mix(in srgb, var(--act) 12%, transparent)); color: var(--ink); font-weight: var(--heavy); }
  aside p.logo { display: flex; align-items: center; gap: 8px; height: 36px; margin-bottom: 8px; color: var(--ink); font-size: 1.05em; }
  .logo::before { content: ""; flex: none; width: 18px; height: 18px; border-radius: min(var(--rs), 6px); background: var(--act); }
  .main { flex: 1; min-width: 0; padding: 18px 40px 18px 20px; }
  .head { height: 52px; } .head p { color: var(--ink2); } .head .btn { width: 78px; padding: 0; overflow: hidden; } .head .btn.p { width: 62px; }
  .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--gap); margin: 14px 0; }
  .stats div { display: flex; flex-direction: column; justify-content: center; height: 64px; padding: 0 12px; border-radius: var(--r); overflow: hidden; }
  .stats b { font-family: var(--font-display, var(--font-sans, system-ui, sans-serif)); font-size: 1.5em; line-height: 1.2; font-weight: var(--font-weight-heading, 600); }
  .tile-1 { background: var(--t1); color: var(--o1); } .tile-2 { background: var(--t2); color: var(--o2); } .tile-3 { background: var(--t3); color: var(--o3); }
  .tb { padding: 0 14px; } .tb .row { height: 52px; } .tb .row + .row { border-top: 1px solid var(--line); } .tb .t { flex: none; }

  .ph { position: absolute; top: 36px; left: 662px; width: 214px; height: 430px; padding: 18px 14px 0; overflow: hidden; border: 6px solid #16161a; border-radius: 34px; outline: 1px solid color-mix(in srgb, var(--fg) 30%, #16161a); background: var(--field); box-shadow: 0 30px 60px -18px #0008; }
  .ph .top { height: 50px; } .ph .top p { color: var(--ink2); }
  .ph .card { margin-top: 10px; padding: 10px 12px; }
  .chart { display: flex; flex-direction: column; height: 136px; } .chart .d { font-size: 1.5em; line-height: 1.2; } .chart svg { display: block; flex: 1; min-height: 0; width: 100%; margin-top: 6px; } .area { fill: var(--c); opacity: 0.16; } .line { fill: none; stroke: var(--c); stroke-width: 2.5; stroke-linejoin: round; }
  .todo .row { height: 26px; gap: 10px; } .todo .done { color: var(--mut); text-decoration: line-through; }
  .ck { flex: none; width: 16px; height: 16px; border: 1.5px solid var(--line); border-radius: min(var(--rs), 5px); } .ck.on { border-color: var(--pri); background: var(--pri); }
  .ph .btn { position: relative; height: 38px; margin-top: 12px; }
</style>
</head>
<body>
<div class="scene">
  <div class="win">
    <aside>
      <p class="d logo">${step.app}</p>
      ${step.nav.map((item, at) => `<p${at === 0 ? ' class="on"' : ""}>${item}</p>`).join("")}
    </aside>
    <div class="main">
      <div class="row head">
        <div class="grow"><p class="s">${step.eyebrow}</p><h1>${step.title}</h1></div>
        <span class="btn">${step.share}</span>
        <span class="btn p">${step.add}</span>
      </div>
      <div class="stats">${step.stats.map(({ value, label }, at) => `<div class="tile-${String(at + 1)}"><b>${value}</b><span class="t">${label}</span></div>`).join("")}</div>
      <section class="card tb">${step.rows.map((row, at) => `<div class="row"><span class="av a${String(at + 1)}">${row.initials}</span><div class="grow"><p class="e">${row.name}</p><p class="m s">${row.note}</p></div><span class="t m s">${row.when}</span><span class="bd ${STATUS_CLASS[row.status]}">${step.status[row.status]}</span></div>`).join("")}</section>
    </div>
  </div>
  <div class="ph">
    <div class="top"><p class="s">${step.phone.day}</p><h2>${step.phone.title}</h2></div>
    <section class="card chart">
      <p class="m s">${step.phone.chart}</p>
      <p class="d">${step.phone.total}</p>
      <svg viewBox="0 0 200 60" preserveAspectRatio="none"><path class="area" d="${TREND} L200 60 L0 60Z"/><path class="line" d="${TREND}" vector-effect="non-scaling-stroke"/></svg>
    </section>
    <section class="card todo">
      <div class="row s"><span class="ck on"></span><span class="t grow done">${step.phone.done}</span></div>
      ${step.phone.tasks.map((task) => `<div class="row s"><span class="ck"></span><span class="t grow">${task}</span></div>`).join("")}
    </section>
    <span class="btn p">${step.add}</span>
  </div>
</div>
</body>
</html>
`;
