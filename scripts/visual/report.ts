import { tint, type Kind } from "./compare";
import { CAP } from "./rank.ts";

// Bump on any visible change to the report; a major bump means report.json changed shape.
export const REPORT_VERSION = "2.4.0";

export type Selection = {
  // Reached stories with a play function, which are never captured.
  playOmitted: number;
  // Affected stories a run did not capture because it was already at its limit.
  leftOut: string[];
  // Changed images and fonts no import leads to, so they could not choose a story.
  unfollowed: string[];
  unfollowedTotal: number;
  // Set when the import graph could not be read; no stories were selected.
  graphError?: string;
};

export type Variant = { name: string; width: number; height: number };

// Every story is photographed once per variant: the same screen at a desktop and a phone width.
export const VARIANTS: Variant[] = [
  { name: "desktop-light", width: 1440, height: 1000 },
  { name: "mobile-light", width: 390, height: 844 },
];

export type Revision = "before" | "after";
export type Status = "changed" | "subtle" | "unchanged" | "added" | "removed";

export type Pair = {
  id: string;
  variant: string;
  status: Status;
  pixels: number;
  // Pixels that differ at all, and the pixels in the picture.
  anyPixels: number;
  total: number;
  before: string | null;
  after: string | null;
  diff: string | null;
};

export type Failure = {
  revision: Revision;
  id: string;
  variant: string;
  message: string;
};
// A story that pins the dark theme has no light capture to compare.
export type Skip = { revision: Revision; id: string; variant: string };

export type Report = {
  version: string;
  base: string;
  head: string;
  startedAt: string;
  seconds: number;
  browser: string;
  pairs: Pair[];
  failures: Failure[];
  skipped: Skip[];
  warnings: string[];
  selection: Selection;
};

export function counts(pairs: Pair[]) {
  const result: Record<Status, number> = {
    changed: 0,
    subtle: 0,
    unchanged: 0,
    added: 0,
    removed: 0,
  };
  for (const pair of pairs) result[pair.status]++;
  return result;
}

const escape = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const statusText: Record<Exclude<Status, "unchanged">, string> = {
  changed: "changed",
  subtle: "subtle",
  added: "story added",
  removed: "story removed",
};

export function gaps(selection: Selection) {
  const { playOmitted, leftOut, unfollowed, unfollowedTotal, graphError } =
    selection;
  const more = unfollowedTotal - unfollowed.length;
  return [
    graphError &&
      `The import graph could not be read (${graphError}), so no stories were selected.`,
    leftOut.length &&
      `${leftOut.length} more affected stories were not captured: a run keeps the ${CAP} closest to the change. Among those left out: ${leftOut.slice(0, 20).join(", ")}${leftOut.length > 20 ? ", ..." : ""}.`,
    playOmitted &&
      `${playOmitted} affected stories with a play function (an interaction test) were not captured, because they can fail to finish in an automated run.`,
    unfollowedTotal &&
      `${unfollowedTotal} changed image or font files are not followed, so they cannot choose a story: ${unfollowed.join(", ")}${more ? `, and ${more} more` : ""}.`,
  ].filter((gap): gap is string => typeof gap === "string");
}

const style = `body{font:14px/1.5 system-ui,sans-serif;margin:24px 0;padding:0 24px;color:#1b1b1f}
code{background:#f0f0f3;padding:1px 4px;border-radius:3px}
details{border:1px solid #d9d9e0;border-radius:6px;margin:8px 0;padding:6px 12px}
summary{cursor:pointer;font-weight:600}
.row{display:flex;gap:12px;margin-top:8px}
figure{flex:1;margin:0;min-width:0}
figcaption{font-size:12px;color:#5a5a66}
img{display:block;max-width:100%;margin:0 auto;border:1px solid #d9d9e0}
figcaption{text-align:center}
.note{color:#5a5a66}
img.zoomable{cursor:zoom-in}
dialog{padding:0;border:0;max-width:96vw;max-height:96vh;overflow:auto;cursor:zoom-out}
dialog::backdrop{background:rgba(0,0,0,.75)}
dialog img{max-width:none;border:0}`;

// Opens a picture at its real size when the page shows it smaller than that.
const zoom = `<dialog aria-label="Full-size picture"><img alt=""></dialog>
<script>
const box = document.querySelector("dialog");
const full = box.querySelector("img");
const pictures = document.querySelectorAll("figure img");
const shrunk = (img) => img.naturalWidth > img.clientWidth;
const mark = (img) => {
  img.classList.toggle("zoomable", shrunk(img));
  img.tabIndex = shrunk(img) ? 0 : -1;
};
const open = (img) => {
  if (!shrunk(img)) return;
  full.src = img.src;
  full.alt = img.alt;
  box.showModal();
};
for (const img of pictures) {
  img.addEventListener("load", () => mark(img));
  img.addEventListener("click", () => open(img));
  img.addEventListener("keydown", (event) => event.key === "Enter" && open(img));
  mark(img);
}
addEventListener("resize", () => pictures.forEach(mark));
box.addEventListener("click", () => box.close());
</script>`;

function percent(count: number, total: number) {
  if (!count) return "0%";
  const value = (100 * count) / total;
  return value < 0.01 ? "under 0.01%" : `${value.toFixed(2)}%`;
}

// What each colour and strength means, drawn by the same function as the difference images.
export function legend() {
  const kinds: [Kind, string][] = [
    ["removed", "Red: removed"],
    ["added", "Green: added"],
    ["changed", "Yellow: any other change, including faint fills"],
  ];
  const swatches = (kind: Kind) =>
    [1, 8, 32, 128]
      .map(
        (delta) =>
          `<span style="display:inline-block;width:14px;height:14px;vertical-align:-2px;margin-left:4px;background:rgb(${tint(kind, delta).map(Math.round).join(",")})"></span>`,
      )
      .join("");
  return `<p class="note">Colour shows what changed, on a grey copy of After (the new version).<br>${kinds
    .map(
      ([kind, text]) =>
        `<span style="margin-right:20px;white-space:nowrap">${text}${swatches(kind)}</span>`,
    )
    .join(
      "",
    )}<br>Stronger colour means the pixel moved further: the swatches show 1, 8, 32 and 128 or more, out of 255.</p>`;
}

// `source` maps a capture path to an image's src, so the report can embed images or link them.
export function html(report: Report, source: (path: string) => string) {
  const figure = (caption: string, path: string | null) =>
    path
      ? `<figure><figcaption>${caption}</figcaption><img src="${escape(source(path))}" alt="${caption}"></figure>`
      : "";
  const total = counts(report.pairs);
  const bullets = (items: string[]) =>
    `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`;
  const list = (title: string, items: string[]) =>
    items.length ? `<h2>${title}</h2>${bullets(items)}` : "";
  // Closed by default, for long lists that need no action.
  const folded = (title: string, items: string[]) =>
    items.length
      ? `<details><summary>${title} (${items.length})</summary>${bullets(items)}</details>`
      : "";
  const pairs = report.pairs
    .filter((pair) => pair.status !== "unchanged")
    .map((pair) => {
      const compared = pair.status === "changed" || pair.status === "subtle";
      const label = `<code>${escape(pair.id)}</code> (${escape(pair.variant)}): ${statusText[pair.status]}${
        pair.status === "changed"
          ? `, ${percent(pair.anyPixels, pair.total)} of pixels (${percent(pair.pixels, pair.total)} strongly)`
          : pair.status === "subtle"
            ? `, ${percent(pair.anyPixels, pair.total)} of pixels`
            : ""
      }`;
      const images = compared
        ? figure("Before", pair.before) +
          figure("After", pair.after) +
          figure("Changes marked on After", pair.diff)
        : figure(
            pair.status === "added" ? "After" : "Before",
            pair.after ?? pair.before,
          );
      return `<details open><summary>${label}</summary><div class="row">${images}</div></details>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Builder UI visual evidence v${escape(report.version)}</title>
<style>${style}</style></head><body>
<h1>UI visual evidence</h1>
<p>Base <code>${escape(report.base)}</code>, proposed <code>${escape(report.head)}</code>. ${report.seconds.toFixed(1)} seconds in ${escape(report.browser)}. Report format v${escape(report.version)}.</p>
<p>${total.changed} changed, ${total.subtle} subtle, ${total.added} story added, ${total.removed} story removed, ${total.unchanged} unchanged captures.</p>
<p><strong>Subtle</strong> means pixels differ, but none strongly enough to count as changed. For greys, every pixel moved 26 levels out of 255 or less. Colours can move further: up to 37 for pure green, 46 for pure red and 78 for pure blue. Anti-aliased edges are ignored in this test.</p>
<p class="note">A story is an example file that shows one screen in one fixed state. The pipeline photographs stories, not the running app.  The percentage is how many pixels differ. Pixel changes are evidence for review, not an approval gate.</p>
${legend()}
${list("Coverage gaps", gaps(report.selection))}${list(
    "Failed captures, not compared",
    report.failures.map(
      (f) => `${f.id} / ${f.variant} (${f.revision}): ${f.message}`,
    ),
  )}${folded(
    "Skipped, not compared",
    report.skipped.map(
      (s) =>
        `${s.id} / ${s.variant} (${s.revision}): the story pins the dark theme`,
    ),
  )}${list("Warnings", report.warnings)}
${pairs}
${zoom}
</body></html>
`;
}
