import { text } from "./definition.ts";

const { sample } = text;

/**
 * The one page every look is drawn on: a sample of a style, not of an app. Every color, font and
 * corner comes from the look's CSS variables and none is set here, so each look restyles it whole.
 */
export const LOOK_SAMPLE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${sample.title}</title>
<style>
  * { box-sizing: border-box; }
  /* Every size is in rem, and a rem follows the smaller of the frame's width and height against
     a 70 x 33 rem page, so the whole sample fits any preview it is drawn in without wrapping. */
  html { font-size: min(100vw / 70, 100vh / 33); }
  body { display: flex; margin: 0; height: 100vh; overflow: hidden; background: var(--background); color: var(--foreground); font-family: var(--font-sans); font-size: 1.625rem; line-height: 1.45; }
  .bar { display: flex; flex: 0 0 13rem; flex-direction: column; gap: 1.25rem; padding: 2.25rem 2rem; background: var(--nav); border-right: 1px solid var(--border); }
  .bar strong { margin-bottom: 0.75rem; font-family: var(--font-display); font-size: 1.875rem; line-height: 1.2; }
  .bar span { color: var(--muted-foreground); font-size: 1.5rem; }
  main { display: flex; flex: 1; flex-direction: column; justify-content: center; gap: 1.5rem; min-width: 0; padding: 2.25rem 3rem; }
  .head, .lead { display: flex; align-items: center; justify-content: space-between; gap: 2.5rem; }
  .head { align-items: flex-start; }
  .eyebrow { margin: 0; color: var(--muted-foreground); font-size: 1.125rem; text-transform: uppercase; letter-spacing: 0.08em; }
  h1 { margin: 0.25rem 0 0; font-family: var(--font-display); font-size: 3rem; line-height: 1.05; }
  h2 { margin: 0; font-family: var(--font-display); font-size: 2.125rem; line-height: 1.2; }
  .lead p { flex: 1; margin: 0; }
  .actions { display: flex; flex: none; align-items: center; gap: 1.5rem; }
  button { flex: none; padding: 1rem 2rem; border-radius: var(--radius); font: inherit; font-weight: 600; }
  .primary { border: 1px solid var(--primary); background: var(--primary); color: var(--primary-foreground); }
  .secondary { border: 1px solid var(--border); background: var(--card); color: var(--foreground); }
  a { color: var(--primary); font-weight: 600; }
  .card { display: flex; flex-direction: column; gap: 0.75rem; padding: 1.75rem 2rem; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); }
  .card p { margin: 0; color: var(--muted-foreground); }
  .row { display: flex; align-items: center; gap: 1rem; margin-top: 0.25rem; }
  input { flex: 1; min-width: 0; padding: 0.75rem 1rem; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--background); color: var(--foreground); font: inherit; }
  .badges { display: flex; flex: none; gap: 0.75rem; }
  .badge { padding: 0.375rem 1rem; border-radius: var(--radius-sm); font-size: 1.25rem; font-weight: 600; }
  .good { background: var(--success); color: var(--success-foreground); }
  .attention { background: var(--warning); color: var(--warning-foreground); }
</style>
</head>
<body>
<div class="bar">
  <strong>${sample.mark}</strong>
  ${sample.links.map((link) => `<span>${link}</span>`).join("\n  ")}
</div>
<main>
  <header class="head">
    <div>
      <p class="eyebrow">${sample.eyebrow}</p>
      <h1>${sample.title}</h1>
    </div>
    <button type="button" class="primary">${sample.primary}</button>
  </header>
  <div class="lead">
    <p>${sample.body}</p>
    <div class="actions">
      <button type="button" class="secondary">${sample.secondary}</button>
      <a href="#">${sample.link}</a>
    </div>
  </div>
  <section class="card">
    <h2>${sample.card}</h2>
    <p>${sample.muted}</p>
    <div class="row">
      <input type="text" aria-label="${sample.field}" placeholder="${sample.field}">
      <div class="badges">
        <span class="badge good">${sample.good}</span>
        <span class="badge attention">${sample.attention}</span>
      </div>
    </div>
  </section>
</main>
</body>
</html>
`;
