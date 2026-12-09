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
  body { display: flex; flex-direction: column; margin: 0; min-height: 100vh; background: var(--background); color: var(--foreground); font-family: var(--font-sans); font-size: 20px; line-height: 1.5; }
  .bar { display: flex; align-items: center; gap: 32px; padding: 22px 56px; background: var(--nav); border-bottom: 1px solid var(--border); }
  .bar strong { margin-right: auto; font-family: var(--font-display); font-size: 26px; }
  .bar span { color: var(--muted-foreground); }
  main { display: flex; flex: 1; flex-wrap: wrap; align-content: center; align-items: center; gap: 56px; width: 100%; max-width: 1240px; margin: 0 auto; padding: 48px 56px; }
  .intro { flex: 1 1 380px; }
  .eyebrow { margin: 0; color: var(--muted-foreground); font-size: 16px; text-transform: uppercase; letter-spacing: 0.08em; }
  h1 { margin: 8px 0 20px; font-family: var(--font-display); font-size: 64px; line-height: 1.05; }
  h2 { margin: 0; font-family: var(--font-display); font-size: 30px; }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 18px; margin-top: 32px; }
  button { padding: 14px 26px; border-radius: var(--radius); font: inherit; font-weight: 600; }
  .primary { border: 1px solid var(--primary); background: var(--primary); color: var(--primary-foreground); }
  .secondary { border: 1px solid var(--border); background: var(--card); color: var(--foreground); }
  a { color: var(--primary); font-weight: 600; }
  .card { display: flex; flex: 1 1 340px; flex-direction: column; gap: 18px; padding: 36px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); }
  .card p { margin: 0; color: var(--muted-foreground); }
  input { padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--background); color: var(--foreground); font: inherit; }
  .badges { display: flex; gap: 10px; }
  .badge { padding: 4px 14px; border-radius: var(--radius-sm); font-size: 16px; font-weight: 600; }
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
  <section class="intro">
    <p class="eyebrow">${sample.eyebrow}</p>
    <h1>${sample.title}</h1>
    <p>${sample.body}</p>
    <div class="actions">
      <button type="button" class="primary">${sample.primary}</button>
      <button type="button" class="secondary">${sample.secondary}</button>
      <a href="#">${sample.link}</a>
    </div>
  </section>
  <section class="card">
    <h2>${sample.card}</h2>
    <p>${sample.muted}</p>
    <input type="text" aria-label="${sample.field}" placeholder="${sample.field}">
    <div class="badges">
      <span class="badge good">${sample.good}</span>
      <span class="badge attention">${sample.attention}</span>
    </div>
  </section>
</main>
</body>
</html>
`;
