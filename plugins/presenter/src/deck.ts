import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deckHtml } from "./html.ts";
import { printDeckPdf } from "./pdf.ts";
import { writePptx } from "./pptx.ts";
import {
  assetKey,
  assetUses,
  checkAssets,
  validateDeck,
  type Assets,
  type Deck,
  type DeckIssue,
} from "./schema.ts";

// The presenter's agent runs this in its workspace, bundled as .inputs/deck.js: it validates
// out/deck.json and writes the HTML viewer deck, native .pptx, and Chromium-printed .pdf.

const SOURCE = join("out", "deck.json");
const DESIGN = join(".inputs", "design");
const MADE = {
  html: join("out", "index.html"),
  pptx: join("out", "deck.pptx"),
  pdf: join("out", "deck.pdf"),
};

const say = (line: string) => {
  process.stdout.write(`${line}\n`);
};

async function readAssets(deck: Deck): Promise<Assets> {
  const assets = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const ref of assetUses(deck)) {
    const key = assetKey(ref);
    if (assets.has(key)) continue;
    const file = Bun.file(ref.path);
    if (await file.exists()) assets.set(key, await file.bytes());
  }
  return assets;
}

async function readTokensCss(): Promise<string | undefined> {
  // One design sits in the folder itself, several in a folder each.
  for (const pattern of ["tokens.css", "*/tokens.css"])
    for await (const path of new Bun.Glob(join(DESIGN, pattern)).scan({
      dot: true,
    }))
      return Bun.file(path).text();
  return undefined;
}

async function refuse(issues: readonly DeckIssue[]): Promise<never> {
  await Promise.all(
    Object.values(MADE).map((path) => rm(path, { force: true })),
  );
  const lines = issues.map(({ path, message }) =>
    message.startsWith(path) ? message : `${path}: ${message}`,
  );
  say(`${SOURCE} needs these fixed, then run this again:\n${lines.join("\n")}`);
  process.exit(1);
}

type RenderResult = { partial: false } | { partial: true; warning: string };

async function render(deck: Deck): Promise<RenderResult> {
  const [assets, tokensCss] = await Promise.all([
    readAssets(deck),
    readTokensCss(),
  ]);
  const issues = checkAssets(deck, assets);
  if (issues.length > 0) return refuse(issues);

  const html = deckHtml(deck, assets, tokensCss);
  await writeFile(MADE.html, html);

  const [pptx, pdf] = await Promise.all([
    writePptx(deck, assets),
    printDeckPdf(MADE.html, MADE.pdf),
  ]);
  await writeFile(MADE.pptx, pptx);
  if (pdf.ok) {
    say(
      `The deck passed. Wrote ${MADE.html}, ${MADE.pptx} and ${MADE.pdf}: ${String(deck.slides.length)} slides.`,
    );
    return { partial: false };
  }
  await rm(MADE.pdf, { force: true });
  const warning = `Partial completion: wrote ${MADE.html} and ${MADE.pptx} (${String(deck.slides.length)} slides), but ${MADE.pdf} failed: ${pdf.reason}.`;
  process.stderr.write(`WARNING: ${warning}\n`);
  say(`WARNING: ${warning}`);
  return { partial: true, warning };
}

let input: unknown;
try {
  input = JSON.parse(await readFile(SOURCE, "utf8"));
} catch (cause) {
  say(
    `${SOURCE} could not be read as JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
  );
  process.exit(1);
}

const validated = validateDeck(input);
if (!validated.ok) await refuse(validated.issues);
else await render(validated.deck);
