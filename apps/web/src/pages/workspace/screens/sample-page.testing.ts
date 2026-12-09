/**
 * A sample page as designer draft-sample saves one: a whole, plain document whose colors, font and
 * corners come only from the theme's CSS variables, so any look can be laid over it.
 */
export const samplePage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Today's walks</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--background); color: var(--foreground); font-family: var(--font-sans); font-size: 15px; }
  .app { display: grid; grid-template-columns: 220px 1fr; min-height: 100vh; }
  nav { display: flex; flex-direction: column; gap: 4px; padding: 20px 12px; border-right: 1px solid var(--border); }
  nav strong { padding: 0 12px 16px; font-size: 18px; }
  nav a { padding: 8px 12px; border-radius: var(--radius); color: var(--muted-foreground); text-decoration: none; }
  nav a[aria-current] { background: var(--card); color: var(--foreground); border: 1px solid var(--border); }
  main { display: flex; flex-direction: column; gap: 20px; padding: 28px 32px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
  h1 { margin: 0; font-size: 26px; }
  header p { margin: 4px 0 0; color: var(--muted-foreground); }
  button { padding: 10px 16px; border: 0; border-radius: var(--radius); background: var(--primary); color: var(--primary-foreground); font: inherit; font-weight: 600; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
  .stat, .walks { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); }
  .stat { padding: 16px; }
  .stat span { color: var(--muted-foreground); font-size: 13px; }
  .stat b { display: block; margin-top: 6px; font-size: 24px; }
  .walks { overflow: hidden; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 12px 16px; text-align: left; border-bottom: 1px solid var(--border); }
  th { color: var(--muted-foreground); font-size: 13px; font-weight: 600; }
  tr:last-child td { border-bottom: 0; }
  .status { color: var(--primary); font-weight: 600; }
  @media (max-width: 640px) { .app { grid-template-columns: 1fr; } nav { display: none; } main { padding: 20px 16px; } }
</style>
</head>
<body>
<div class="app">
  <nav aria-label="Main">
    <strong>Pawpath</strong>
    <a href="#" aria-current="page">Today</a>
    <a href="#">Dogs</a>
    <a href="#">Owners</a>
    <a href="#">Invoices</a>
  </nav>
  <main>
    <header>
      <div>
        <h1>Today's walks</h1>
        <p>Tuesday 8 December · 6 walks · 2 walkers</p>
      </div>
      <button type="button">Book a walk</button>
    </header>
    <section class="stats" aria-label="Today">
      <div class="stat"><span>Walks booked</span><b>6</b></div>
      <div class="stat"><span>Dogs out now</span><b>3</b></div>
      <div class="stat"><span>Hours walked</span><b>4.5</b></div>
      <div class="stat"><span>Owed this week</span><b>£312</b></div>
    </section>
    <section class="walks" aria-label="Walks">
      <table>
        <thead><tr><th>Time</th><th>Dog</th><th>Walker</th><th>Route</th><th>Status</th></tr></thead>
        <tbody>
          <tr><td>8:30</td><td>Biscuit</td><td>Maya</td><td>Elm Park loop</td><td class="status">Done</td></tr>
          <tr><td>9:15</td><td>Pepper and Olive</td><td>Maya</td><td>Canal path</td><td class="status">Out now</td></tr>
          <tr><td>10:00</td><td>Rufus</td><td>Tom</td><td>Hill Road field</td><td class="status">Out now</td></tr>
          <tr><td>12:30</td><td>Mochi</td><td>Tom</td><td>Elm Park loop</td><td>Booked</td></tr>
          <tr><td>14:00</td><td>Bramble</td><td>Maya</td><td>Riverside</td><td>Booked</td></tr>
        </tbody>
      </table>
    </section>
  </main>
</div>
</body>
</html>
`;
