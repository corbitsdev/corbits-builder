import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Screen } from "./screens.ts";
import type { Reason } from "./select.ts";

export const variants = [
  { name: "desktop-light", width: 1440, height: 1000, mode: "light" },
  { name: "desktop-dark", width: 1440, height: 1000, mode: "dark" },
  { name: "mobile-light", width: 390, height: 844, mode: "light" },
  { name: "mobile-dark", width: 390, height: 844, mode: "dark" },
] as const;

export type Variant = (typeof variants)[number];

// "desktop-light,mobile-dark" picks variants; nothing picks them all.
export function parseVariants(text: string | undefined): readonly Variant[] {
  if (!text) return variants;
  const picked = text.split(",").map((name) => {
    const variant = variants.find((v) => v.name === name);
    if (!variant)
      throw new Error(
        `Unknown variant "${name}"; use ${variants.map((v) => v.name).join(", ")}`,
      );
    return variant;
  });
  return variants.filter((variant) => picked.includes(variant));
}

// Wording for a reviewer. The stored status stays added, removed, changed or unchanged.
export const statusLabel = {
  added: "story added",
  removed: "story removed",
  changed: "changed",
  unchanged: "unchanged",
} as const;
// What the classifier found about a removed story's component file. These are statements about
// files, not about whether the screen can be reached in the running app.
export const screenLabel = {
  present: "story removed, related component file found",
  possible: "story removed, possible match by file name",
  removed: "story removed, original component file missing",
  unknown: "story removed, component status unknown",
} as const;
// Names the path shown under a removed story: a firm match or a guess.
export function screenAtLabel(screen: Screen | undefined) {
  return screen === "possible"
    ? "Possible match by file name"
    : "Related component file";
}
export function pairLabel(pair: {
  status: keyof typeof statusLabel;
  screen?: Screen;
}) {
  return pair.status === "removed" && pair.screen
    ? screenLabel[pair.screen]
    : statusLabel[pair.status];
}
// One sentence on the removed stories, or nothing when there are none or none were classified.
export function screenSummary(
  pairs: readonly { status: string; screen?: Screen }[],
) {
  const removed = pairs.filter(
    (pair) => pair.status === "removed" && pair.screen,
  );
  if (!removed.length) return "";
  const count = (screen: Screen) =>
    removed.filter((pair) => pair.screen === screen).length;
  return `Of ${removed.length} story removed captures: ${(["present", "possible", "removed", "unknown"] as const).map((screen) => `${count(screen)} ${screenLabel[screen].replace("story removed, ", "")}`).join(", ")}.`;
}
// Shown where the image would be: Before when the story is new, After when the story is gone.
const newMark = "<No story before>";
const removedMark = "<No story after>";

// Said once in every report and comment, because "removed" is easy to read as "the screen is
// gone", and the pipeline cannot tell that from "nothing photographs the screen any more".
// The key to every tag a pair can carry, shown near the top of the markdown and the page.
export const labelKey: readonly (readonly [string, string])[] = [
  ["changed", "Photographed before and after, and the pixels differ."],
  ["unchanged", "Photographed before and after, and the pixels are the same."],
  [
    "story added",
    "A new story: nothing was photographed before. A new screen, or an existing one that now has a story.",
  ],
  [
    "story removed",
    "The story file is gone. Anything after the comma says what we found about its component file.",
  ],
  [
    screenLabel.present,
    "The component file the story imported still exists in the new version, at the same path or moved.",
  ],
  [
    screenLabel.possible,
    "A new file with the same name exists. This is a guess from the file name alone.",
  ],
  [
    screenLabel.removed,
    "The component file the story imported is not in the app any more.",
  ],
  [
    screenLabel.unknown,
    "We could not tie the story to a component file, so we do not guess.",
  ],
];
export const storyDefinition =
  'A story is an example file that shows one screen in one fixed state; the pipeline photographs stories, not the running app. "Story added" and "story removed" describe that file only. The note after "story removed" is a check of file paths and names, not proof that the screen can or cannot be reached. The key below explains each tag.';

// Accepts only a GitHub pull request URL, so a report cannot link anywhere else.
export function parsePullRequest(
  url: string | undefined,
): { number: number; url: string } | undefined {
  if (!url) return undefined;
  const match = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)$/.exec(
    url,
  );
  if (!match?.[1]) throw new Error(`Not a GitHub pull request URL: ${url}`);
  return { number: Number(match[1]), url };
}

// "125,985 differing pixels, 6.1%". The share is of the larger image; small ones keep two digits.
export function changeSize(pair: Pick<Pair, "pixels" | "area">) {
  const count = `${pair.pixels.toLocaleString("en-US")} differing pixels`;
  if (!pair.area) return count;
  const share = (pair.pixels / pair.area) * 100;
  const text =
    share < 0.01 ? "<0.01" : share < 10 ? share.toFixed(2) : share.toFixed(1);
  return `${count}, ${text}%`;
}

export function sceneLabel(report: Pick<Report, "scenes">, story: string) {
  const id = report.scenes?.[story];
  return id ? `${id} ${story}` : story;
}

export type Capture = { id: string; variant: string; file: string };
export type Pair = {
  id: string;
  variant: string;
  status: "added" | "removed" | "changed" | "unchanged";
  before: string | null;
  after: string | null;
  diff: string | null;
  pixels: number;
  // Pixels compared (the larger of the two images), so a change can be shown as a share.
  area?: number;
  renamed?: { before: string; after: string };
  // For a removed story: what was found about its component file, and where (in the head).
  screen?: Screen;
  screenAt?: string;
  // The story ID the capture was taken under, when an alias folded it onto a different pair ID
  // and only one side exists. Its image file is named after this ID, not the pair's.
  source?: string;
};
export type Failure = {
  revision: "before" | "after";
  id: string;
  variant: string;
  message: string;
};
// A capture that is not compared, on purpose and not because anything broke: a light variant of
// a story pinned to dark, or a scene whose two versions cannot be lined up.
export type Skip = {
  revision: "before" | "after";
  id: string;
  variant: string;
  reason: "pinned-dark" | "theme-pin-changed" | "same-scene-twice";
};
export const skipReasons: Record<Skip["reason"], string> = {
  "pinned-dark":
    "the story pins the dark theme, so its light variant repeats the dark image",
  "theme-pin-changed":
    "the story pins the dark theme in only one of the two versions, so the images are not comparable",
  "same-scene-twice":
    "two stories in this version show the same scene, so we cannot tell which one to compare",
};
// The version of the report format. Bump it when the report's fields or layout change:
// the minor for a visible or additive change, the major for a break in report.json.
export const REPORT_VERSION = "0.15.0";

// The run's start in the time zone of the machine that renders the report; the zone is named so a
// report opened elsewhere still says when it was made. Nothing is shown for a time that does not parse.
export function startedLabel(startedAt: string | undefined, timeZone?: string) {
  if (startedAt === undefined) return undefined;
  const time = new Date(startedAt);
  if (Number.isNaN(time.getTime())) return undefined;
  const zone = timeZone === undefined ? {} : { timeZone };
  const date = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    ...zone,
  }).format(time);
  const clock = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    ...zone,
  }).format(time);
  return `${date}, ${clock}`;
}

export type Report = {
  // Absent in reports made before versioning began.
  version?: string;
  base: string;
  head: string;
  // When the run started, as an ISO time. Absent in reports made before 0.15.0.
  startedAt?: string;
  seconds: number;
  browser: string;
  pairs: Pair[];
  failures: Failure[];
  // Captures left out on purpose. Absent in reports made before 0.9.0.
  skipped?: Skip[];
  warnings: string[];
  // Present only when a subset of variants was captured (a quick local run).
  variants?: string[];
  // The ID of each scene (story) in the report: S-07 for a standing scene, H-3F9A2C otherwise.
  scenes?: Record<string, string>;
  // The pull request this report is for, when there is one (CI, or a branch with an open PR).
  pull?: { number: number; url: string };
  // How many stories and story files each revision has, so a mass deletion or addition shows.
  inventory?: { before: Inventory; after: Inventory };
  // Why each story is captured: always (tagged), its own file changed, or it shows a changed
  // component, that component's parent or a page. `because` names the changed file behind the
  // last three. leftOut holds the affected stories that were not captured because of the cap.
  selection: {
    reasons: Record<string, Reason>;
    because?: Record<string, string>;
    noScene?: { page: string; because: string }[];
    leftOut: string[];
    // How much of the source the import graph read, for anyone checking why a scene was not picked.
    graph?: {
      files: number;
      oversized: number;
      unscanned: number;
      unresolved: number;
    };
  };
};

export type Inventory = { stories: number; files: number };

// One line for the report header; empty for reports made before it existed.
export function inventoryNote(report: Pick<Report, "inventory">) {
  const inventory = report.inventory;
  if (!inventory) return "";
  const { before, after } = inventory;
  const files =
    before.files === after.files
      ? "unchanged"
      : `${before.files} before, ${after.files} after`;
  const stories =
    before.stories === after.stories
      ? `${after.stories}, unchanged`
      : `${before.stories} before, ${after.stories} after`;
  return `Stories: ${stories}. Story files: ${files}.`;
}

const roleReason: Record<string, string> = {
  component: "shows a changed component",
  parent: "shows the parent of a changed component",
  page: "shows a page that holds a changed component",
};
const WHY_LIMIT = 40;

export function changedStoryNote(report: Report) {
  // Standing scenes are always captured; the selector tags them as changed, but this PR did not
  // pick them, so they are not counted here.
  const picked = (reason: string) =>
    Object.entries(report.selection.reasons)
      .filter(
        ([id, found]) =>
          found === reason && !report.scenes?.[id]?.startsWith("S-"),
      )
      .map(([id]) => id)
      .sort();
  const changed = picked("changed");
  const byRole = Object.keys(roleReason).map(
    (reason) => [reason, picked(reason)] as const,
  );
  const because = report.selection.because ?? {};
  const noScene = report.selection.noScene ?? [];
  const why = byRole
    .flatMap(([reason, ids]) => ids.map((id) => [reason, id] as const))
    .slice(0, WHY_LIMIT)
    .map(
      ([reason, id]) =>
        `${report.scenes?.[id] ? `${report.scenes[id]} ` : ""}\`${id}\` ${roleReason[reason]}${because[id] ? `: \`${because[id]}\` changed` : ""}`,
    );
  const left = report.selection.leftOut.length;
  return {
    changed,
    left,
    why,
    text: [
      changed.length
        ? `${changed.length} stories are included because this PR changed them.`
        : "",
      ...byRole
        .filter(([, ids]) => ids.length)
        .map(
          ([reason, ids]) =>
            `${ids.length} stories are included because they ${roleReason[reason]?.replace(/^shows/, "show")}.`,
        ),
      !changed.length && !byRole.some(([, ids]) => ids.length)
        ? "No stories were added for this PR's changes; only the always-captured set is shown."
        : "",
      noScene.length
        ? `A change reaches ${noScene.length === 1 ? "a page" : "pages"} with no whole-page story, so nothing shows ${noScene.length === 1 ? "it" : "them"}: ${noScene.map((page) => `${page.page} (\`${page.because}\`)`).join(", ")}.`
        : "",
      left
        ? `${left} more affected stories were not captured (limit reached): ${report.selection.leftOut.slice(0, 20).join(", ")}${left > 20 ? ", ..." : ""}.`
        : "",
    ].filter(Boolean),
  };
}

// A single-colour screenshot is usually a blank render. It is reported, not failed,
// because a few stories are a flat colour on purpose.
export function isSingleColour(image: Buffer) {
  const { data } = PNG.sync.read(image);
  for (let i = 4; i < data.length; i += 4)
    if (
      data[i] !== data[0] ||
      data[i + 1] !== data[1] ||
      data[i + 2] !== data[2] ||
      data[i + 3] !== data[3]
    )
      return false;
  return true;
}

// Differing pixels use two colours so a moved element is not a double diff: red where content
// was in Before and is gone in After, green where content appears in After,
// yellow where both have content and differ. "Content" is the
// distance from each image's own background (its top-left pixel), so light and dark mode agree.
const removedColor = [255, 0, 0];
const addedColor = [0, 190, 0];
// Both images have content here and the pixel differs: neither side is simply gone or new.
const overlapColor = [255, 200, 0];
// Anti-aliased edge pixels are drawn gray so they do not pick up the red or green.
// Shown in every report next to the highlighted difference images.
export const diffLegend =
  "Difference images: red is removed, green is added, yellow is content in both images with a different value, and gray is anti-aliased edge detail (shown, not counted as changed).";
export const diffCaption =
  "Highlighted difference (red removed, green added, yellow overlap, gray edge detail only, not counted)";
const edgeColor = [170, 170, 170];
const contentThreshold = 96;

function ink(image: PNG, offset: number) {
  if (image.data[offset + 3] === 0) return 0;
  let total = 0;
  for (let channel = 0; channel < 3; channel++)
    total += Math.abs(
      (image.data[offset + channel] ?? 0) - (image.data[channel] ?? 0),
    );
  return total;
}

export function compare(before: Buffer, after: Buffer) {
  const a = PNG.sync.read(before);
  const b = PNG.sync.read(after);
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const left = new PNG({ width, height, fill: true });
  const right = new PNG({ width, height, fill: true });
  PNG.bitblt(a, left, 0, 0, a.width, a.height, 0, 0);
  PNG.bitblt(b, right, 0, 0, b.width, b.height, 0, 0);
  const diff = new PNG({ width, height });
  const pixels = pixelmatch(left.data, right.data, diff.data, width, height, {
    threshold: 0.1,
    includeAA: false,
    diffColor: removedColor as [number, number, number],
    aaColor: edgeColor as [number, number, number],
  });
  for (let i = 0; i < diff.data.length; i += 4) {
    if (
      diff.data[i] !== removedColor[0] ||
      diff.data[i + 1] !== removedColor[1] ||
      diff.data[i + 2] !== removedColor[2]
    )
      continue;
    const was = ink(left, i);
    const now = ink(right, i);
    const color =
      was > contentThreshold && now > contentThreshold
        ? overlapColor
        : now > was
          ? addedColor
          : removedColor;
    diff.data[i] = color[0] ?? 0;
    diff.data[i + 1] = color[1] ?? 0;
    diff.data[i + 2] = color[2] ?? 0;
  }
  return { pixels, area: width * height, image: PNG.sync.write(diff) };
}

// A story that failed or was not compared on either side is listed and left out of the pairs. Stories
// are matched by their canonical ID, so a failure under a renamed story's new name also drops
// the capture its old name made on the other side, which would otherwise look removed or added.
export function dropFailed(
  captures: Capture[],
  failures: { id: string; variant: string }[],
  canonical: (story: string) => string = (story) => story,
) {
  const failed = new Set(
    failures.map((failure) => `${canonical(failure.id)}/${failure.variant}`),
  );
  return captures.filter(
    (item) => !failed.has(`${canonical(item.id)}/${item.variant}`),
  );
}

// A variant skipped in one revision but captured in the other means the story's theme pin
// changed. Pairing what is left would show it as added or removed, so the capture on the other
// side is listed as not compared instead.
export function themePinChanges(
  before: Capture[],
  after: Capture[],
  skipped: Skip[],
  canonical: (story: string) => string,
): Skip[] {
  const key = (item: { id: string; variant: string }) =>
    `${canonical(item.id)}/${item.variant}`;
  const captured = {
    before: new Set(before.map(key)),
    after: new Set(after.map(key)),
  };
  const found = new Map<string, Skip>();
  for (const skip of skipped) {
    const other = skip.revision === "before" ? "after" : "before";
    if (skip.reason !== "pinned-dark" || !captured[other].has(key(skip)))
      continue;
    found.set(key(skip), {
      revision: other,
      id: canonical(skip.id),
      variant: skip.variant,
      reason: "theme-pin-changed",
    });
  }
  return [...found.values()];
}

// Two stories on one side that fold onto the same scene would overwrite each other when paired,
// so the scene is listed as not compared.
export function duplicateScenes(
  captures: Capture[],
  revision: "before" | "after",
  canonical: (story: string) => string,
): Skip[] {
  const seen = new Map<string, string[]>();
  for (const { id, variant } of captures) {
    const key = `${canonical(id)}/${variant}`;
    seen.set(key, [...(seen.get(key) ?? []), id]);
  }
  return [...seen.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([key]) => {
      const [scene = "", variant = ""] = key.split("/");
      return {
        revision,
        id: scene,
        variant,
        reason: "same-scene-twice" as const,
      };
    });
}

// canonical folds a renamed story onto its scene's one story ID, so a rename pairs up instead of
// showing as one removed and one net new scene.
export async function pairCaptures(
  directory: string,
  before: Capture[],
  after: Capture[],
  canonical: (story: string) => string = (story) => story,
) {
  const key = (capture: Capture) =>
    `${canonical(capture.id)}/${capture.variant}`;
  const left = new Map(before.map((capture) => [key(capture), capture]));
  const right = new Map(after.map((capture) => [key(capture), capture]));
  const pairs: Pair[] = [];
  await mkdir(join(directory, "diff"), { recursive: true });
  for (const id of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const a = left.get(id);
    const b = right.get(id);
    const capture = a ?? b;
    if (!capture) throw new Error(`Missing capture: ${id}`);
    const pair: Pair = {
      id: canonical(capture.id),
      variant: capture.variant,
      status: a ? "removed" : "added",
      before: a ? a.file : null,
      after: b ? b.file : null,
      diff: null,
      pixels: 0,
    };
    if (!(a && b) && capture.id !== pair.id) pair.source = capture.id;
    if (a && b) {
      const result = compare(
        Buffer.from(await Bun.file(join(directory, a.file)).arrayBuffer()),
        Buffer.from(await Bun.file(join(directory, b.file)).arrayBuffer()),
      );
      pair.pixels = result.pixels;
      pair.area = result.area;
      if (a.id !== b.id) pair.renamed = { before: a.id, after: b.id };
      pair.status = result.pixels > 0 ? "changed" : "unchanged";
      if (pair.status === "changed") {
        pair.diff = `diff/${pair.id}-${capture.variant}.png`;
        await Bun.write(join(directory, pair.diff), result.image);
      }
    }
    pairs.push(pair);
  }
  return pairs;
}

// One self-contained file for a reviewer to open: every image is embedded as a data URI.
// An image whose bytes appear more than once (an unchanged scene's before and after are the same
// picture) is stored once, as a CSS background, and each place that shows it points at that rule.
export async function standaloneHtml(report: Report, directory: string) {
  const files = new Map<
    string,
    { hash: string; bytes: Buffer; width: number; height: number }
  >();
  const counts = new Map<string, number>();
  for (const pair of report.pairs)
    for (const path of [pair.before, pair.after, pair.diff]) {
      if (!path) continue;
      const known = files.get(path);
      if (known) {
        counts.set(known.hash, (counts.get(known.hash) ?? 0) + 1);
        continue;
      }
      const bytes = Buffer.from(
        await Bun.file(join(directory, path)).arrayBuffer(),
      );
      const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
      files.set(path, {
        hash,
        bytes,
        width: bytes.readUInt32BE(16),
        height: bytes.readUInt32BE(20),
      });
      counts.set(hash, (counts.get(hash) ?? 0) + 1);
    }
  const uri = (bytes: Buffer) =>
    `data:image/png;base64,${bytes.toString("base64")}`;
  const shared = new Map<
    string,
    { name: string; width: number; height: number }
  >();
  const names = new Map<string, string>();
  const rules: string[] = [];
  for (const [path, file] of files) {
    if ((counts.get(file.hash) ?? 0) < 2) continue;
    let name = names.get(file.hash);
    if (!name) {
      name = `shot${names.size}`;
      names.set(file.hash, name);
      rules.push(`.${name}{background-image:url(${uri(file.bytes)})}`);
    }
    shared.set(path, { name, width: file.width, height: file.height });
  }
  return html(report, {
    source: (path) => {
      const file = files.get(path);
      return file ? uri(file.bytes) : path;
    },
    linkImages: false,
    shared,
    css: rules.join(""),
  });
}

// How many captures were compared, skipped, failed and left out by the cap, so a reader can tell
// a clean run from one that quietly covered less.
export function coverageLine(report: Report) {
  const compared = report.pairs.filter(
    (pair) => pair.status === "changed" || pair.status === "unchanged",
  ).length;
  const capped = report.selection.leftOut.length;
  return `${compared} compared in both revisions, ${(report.skipped ?? []).length} not compared, ${report.failures.length} failed, ${capped} stories left out by the cap.`;
}

// A tag as it looks beside each result, so the key matches what a reader sees: added and
// removed stories carry a badge, changed and unchanged are plain text.
export function tagMarkup(tag: string, escape: (value: string) => string) {
  if (tag === statusLabel.added)
    return `<strong class="flag new">${escape(tag)}</strong>`;
  if (tag.startsWith(statusLabel.removed))
    return `<strong class="flag removed">${escape(tag)}</strong>`;
  return escape(tag);
}

export function markdown(report: Report, imageRoot = ".", changedOnly = false) {
  const lines = [
    "<!-- builder-visual-evidence -->",
    "## UI visual evidence",
    "",
    `Report format v${report.version ?? "unversioned"}`,
    "",
    `Base: \`${report.base}\``,
    `Proposed: \`${report.head}\``,
    ...(report.pull
      ? [`Pull request: [#${report.pull.number}](${report.pull.url})`]
      : []),
    "",
    `Capture and comparison: ${report.seconds.toFixed(1)} seconds. Browser: ${report.browser}.`,
    "",
    "Pixel changes are evidence for review, not an approval gate.",
    "",
  ];
  const counts = report.pairs.reduce(
    (result, pair) => {
      result[pair.status]++;
      return result;
    },
    { added: 0, removed: 0, changed: 0, unchanged: 0 },
  );
  lines.push(
    `${counts.changed} changed, ${counts.added} ${statusLabel.added}, ${counts.removed} ${statusLabel.removed}, ${counts.unchanged} unchanged captures.`,
    "",
    storyDefinition,
    "",
    "| Tag | Meaning |",
    "| --- | --- |",
    ...labelKey.map(([tag, meaning]) => `| **${tag}** | ${meaning} |`),
    "",
    ...(screenSummary(report.pairs) ? [screenSummary(report.pairs), ""] : []),
  );
  if (report.variants)
    lines.push(
      `Partial run: only ${report.variants.join(", ")} captured. This is not the full CI set.`,
      "",
    );
  const note = changedStoryNote(report);
  lines.push(diffLegend, "", ...note.text, "");
  if (note.why.length) lines.push(...note.why.map((line) => `- ${line}`), "");
  if (inventoryNote(report)) lines.push(inventoryNote(report), "");
  if (report.failures.length)
    lines.push(
      `${report.failures.length} captures failed and are not compared:`,
      "",
      ...report.failures.map(
        (failure) =>
          `- \`${failure.id}\` / ${failure.variant} (${failure.revision}): ${failure.message}`,
      ),
      "",
    );
  lines.push(coverageLine(report), "");
  if (report.skipped?.length)
    lines.push(
      `${report.skipped.length} captures were not compared, and nothing failed:`,
      "",
      ...report.skipped.map(
        (skip) =>
          `- \`${skip.id}\` / ${skip.variant} (${skip.revision}): ${skipReasons[skip.reason]}`,
      ),
      "",
    );
  if (report.warnings.length)
    lines.push("Warnings:", "", ...report.warnings.map((w) => `- ${w}`), "");
  for (const pair of report.pairs) {
    if (changedOnly && pair.status === "unchanged") continue;
    const image = (path: string | null, label: string) =>
      `![${label}](${imageRoot}/${path ?? ""})`;
    lines.push(
      `### ${sceneLabel(report, pair.id)} / ${pair.variant}: ${pairLabel(pair)}${pair.status === "changed" ? ` (${changeSize(pair)})` : ""}`,
      "",
    );
    if (pair.renamed)
      lines.push(
        `Renamed: \`${pair.renamed.before}\` is now \`${pair.renamed.after}\`.`,
        "",
      );
    if (pair.status === "added")
      lines.push(
        "| Before | After |",
        "| --- | --- |",
        `| \`${newMark}\` | ${image(pair.after, "After")} |`,
        "",
      );
    else if (pair.status === "removed")
      lines.push(
        ...(pair.screenAt
          ? [`${screenAtLabel(pair.screen)}: \`${pair.screenAt}\`.`, ""]
          : []),
        "| Before | After |",
        "| --- | --- |",
        `| ${image(pair.before, "Before")} | \`${removedMark}\` |`,
        "",
      );
    else if (pair.status === "changed")
      lines.push(
        "| Before | After | Difference |",
        "| --- | --- | --- |",
        `| ${image(pair.before, "Before")} | ${image(pair.after, "After")} | ${image(pair.diff, diffCaption)} |`,
        "",
      );
    else
      lines.push(
        "| Before | After |",
        "| --- | --- |",
        `| ${image(pair.before, "Before")} | ${image(pair.after, "After")} |`,
        "",
      );
  }
  return lines.join("\n");
}

export type HtmlOptions = {
  // Maps a capture path to the value of an image's src.
  source?: (path: string) => string;
  // Images link to their file, which works for files but not for data: URIs.
  linkImages?: boolean;
  // Images stored once as a CSS rule: the class that holds the picture, and its size.
  shared?: Map<string, { name: string; width: number; height: number }>;
  // Extra CSS for those rules.
  css?: string;
};

export function html(report: Report, options: HtmlOptions = {}) {
  const source = options.source ?? ((path: string) => path);
  const linkImages = options.linkImages ?? true;
  const escape = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  const image = (path: string | null, label: string) => {
    if (!path) return "";
    const reuse = options.shared?.get(path);
    if (reuse)
      return `<div class="shot ${reuse.name}" role="img" aria-label="${label}" style="aspect-ratio:${reuse.width}/${reuse.height}"></div>`;
    const src = escape(source(path));
    const img = `<img loading="lazy" src="${src}" alt="${label}">`;
    return linkImages ? `<a href="${src}">${img}</a>` : img;
  };
  const figure = (caption: string, path: string | null) =>
    `<figure><figcaption>${caption}</figcaption>${image(path, caption)}</figure>`;
  const section = (pair: Report["pairs"][number]) => {
    const moved = pair.renamed
      ? ` (renamed: ${escape(pair.renamed.before)} to ${escape(pair.renamed.after)})`
      : "";
    const name = `${escape(sceneLabel(report, pair.id))} / ${escape(pair.variant)}${moved}`;
    const anchor = report.scenes?.[pair.id]
      ? ` id="${escape(report.scenes[pair.id] ?? "")}-${escape(pair.variant)}"`
      : "";
    return renderPair(pair, name, anchor);
  };
  const renderPair = (
    pair: Report["pairs"][number],
    name: string,
    anchor: string,
  ) => {
    if (pair.status === "added")
      return `<details${anchor}><summary>${name}: <strong class="flag new">story added</strong></summary><div class="pair two"><figure><figcaption>Before</figcaption><div class="gone">${escape(newMark)}</div></figure>${figure("After", pair.after)}</div></details>`;
    if (pair.status === "removed")
      return `<details${anchor}><summary>${name}: <strong class="flag removed">${escape(pairLabel(pair))}</strong></summary>${pair.screenAt ? `<p>${escape(screenAtLabel(pair.screen))}: <code>${escape(pair.screenAt)}</code>.</p>` : ""}<div class="pair two">${figure("Before", pair.before)}<figure><figcaption>After</figcaption><div class="gone">${escape(removedMark)}</div></figure></div></details>`;
    if (pair.status === "unchanged")
      return `<details${anchor}><summary>${name}: unchanged</summary><div class="pair">${figure("Before", pair.before)}${figure("After", pair.after)}<figure><figcaption>Difference</figcaption><div class="gone">No difference</div></figure></div></details>`;
    return `<details open${anchor}><summary>${name}: changed (${changeSize(pair)})</summary><div class="pair">${figure("Before", pair.before)}${figure("After", pair.after)}${figure(diffCaption, pair.diff)}</div></details>`;
  };
  type PairItem = Report["pairs"][number];
  const counts = (pairs: PairItem[]) => {
    const order = [
      "changed",
      "story added",
      "story removed",
      screenLabel.present,
      screenLabel.possible,
      screenLabel.removed,
      screenLabel.unknown,
      "unchanged",
    ];
    const tally = new Map<string, number>();
    for (const pair of pairs)
      tally.set(pairLabel(pair), (tally.get(pairLabel(pair)) ?? 0) + 1);
    return order
      .filter((label) => tally.has(label))
      .map((label) => `${tally.get(label)} ${label}`)
      .join(", ");
  };
  // Only Desktop Light is open by default: the view a reviewer looks at first. Every other group
  // stays closed and its heading counts say whether it needs opening. A run without Desktop
  // Light falls back to opening groups with a difference.
  const hasDesktopLight = report.pairs.some(
    (p) => p.variant === "desktop-light",
  );
  const opens = (pairs: PairItem[]) =>
    hasDesktopLight
      ? pairs.some((p) => p.variant === "desktop-light")
      : pairs.some((p) => p.status !== "unchanged");
  const group = (label: string, pairs: PairItem[], inner: string) =>
    `<details class="group"${opens(pairs) ? " open" : ""}><summary><strong>${escape(label)}</strong>: ${escape(counts(pairs))}</summary>${inner}</details>`;
  const present = (values: string[], preferred: string[]) =>
    [...new Set(values)].sort((a, b) => {
      const rank = (v: string) =>
        preferred.includes(v) ? preferred.indexOf(v) : preferred.length;
      return rank(a) - rank(b) || (a < b ? -1 : 1);
    });
  const title = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
  const device = (pair: PairItem) => pair.variant.split("-")[0] ?? pair.variant;
  const theme = (pair: PairItem) => pair.variant.split("-").slice(1).join("-");
  // Device, then theme, then the scenes in ID order.
  const byVariant = (pairs: PairItem[]) =>
    present(pairs.map(device), ["desktop", "mobile"])
      .map((d) => {
        const inDevice = pairs.filter((p) => device(p) === d);
        const themes = present(inDevice.map(theme), ["light", "dark"]).map(
          (t) => {
            const inTheme = inDevice.filter((p) => theme(p) === t);
            return group(
              title(t || "Default"),
              inTheme,
              inTheme.map(section).join(""),
            );
          },
        );
        return group(title(d), inDevice, themes.join(""));
      })
      .join("");
  // Reports from before scene IDs existed have no S and H split.
  const standing = (pair: PairItem) =>
    report.scenes?.[pair.id]?.startsWith("S-");
  const sections = report.scenes
    ? [
        ["Standing scenes (S-)", report.pairs.filter(standing)],
        ["Other stories (H-)", report.pairs.filter((p) => !standing(p))],
      ]
        .filter(([, pairs]) => (pairs as PairItem[]).length)
        .map(([label, pairs]) =>
          group(
            label as string,
            pairs as PairItem[],
            byVariant(pairs as PairItem[]),
          ),
        )
    : [byVariant(report.pairs)];
  const problems = [
    ...report.failures.map(
      (failure) =>
        `<li><strong>Failed</strong> ${escape(failure.id)} / ${escape(failure.variant)} (${failure.revision}): ${escape(failure.message)}</li>`,
    ),
    ...report.warnings.map((w) => `<li>Warning: ${escape(w)}</li>`),
  ];
  const skippedList = report.skipped?.length
    ? `<details><summary>${report.skipped.length} captures not compared (nothing failed)</summary><ul>${report.skipped.map((skip) => `<li>${escape(skip.id)} / ${escape(skip.variant)} (${skip.revision}): ${escape(skipReasons[skip.reason])}</li>`).join("")}</ul></details>`
    : "";
  const pullLine = report.pull
    ? `<br>Pull request: <a href="${escape(report.pull.url)}">#${report.pull.number}</a>`
    : "";
  const partial = report.variants
    ? `<p><strong>Partial run:</strong> only ${escape(report.variants.join(", "))} captured. This is not the full CI set.</p>`
    : "";
  const selectionNote =
    partial +
    changedStoryNote(report)
      .text.map((line) => `<p>${escape(line)}</p>`)
      .join("") +
    (changedStoryNote(report).why.length
      ? `<ul>${changedStoryNote(report)
          .why.map((line) => `<li>${escape(line)}</li>`)
          .join("")}</ul>`
      : "") +
    (inventoryNote(report) ? `<p>${escape(inventoryNote(report))}</p>` : "");
  const problemList = problems.length
    ? `<h2>Failures and warnings</h2><ul>${problems.join("")}</ul>`
    : "";
  const started = startedLabel(report.startedAt);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'"><title>Builder UI visual evidence v${escape(report.version ?? "unversioned")}${report.pull ? ` (PR #${report.pull.number})` : ""}${started === undefined ? "" : ` · ${escape(started)}`}</title><style>body{font:16px system-ui;margin:24px;color:#222;background:#fff}code{overflow-wrap:anywhere}details{border-top:1px solid #ccc;padding:16px 0}summary{cursor:pointer}.pair{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.pair.two{grid-template-columns:repeat(2,minmax(0,1fr))}.pair.one{grid-template-columns:minmax(0,640px)}.gone{display:flex;align-items:center;justify-content:center;min-height:240px;border:2px dashed #bbb;color:#666;font:600 18px ui-monospace,monospace}figure{margin:12px 0}figcaption{font-weight:bold;margin-bottom:8px}img{width:100%;border:1px solid #ddd}@media(max-width:700px){.pair{grid-template-columns:1fr}}.group{border-top:2px solid #999;padding:12px 0 12px 16px}.group>summary{font-size:18px}.flag{font-weight:800;text-transform:uppercase;letter-spacing:.05em;padding:2px 8px;border:2px solid #222;border-radius:4px}.flag.new{background:#222;color:#fff}.flag.removed{background:#fff;color:#222}.key{border-collapse:collapse;margin:8px 0}.key th,.key td{border:1px solid #ccc;padding:4px 10px;text-align:left;vertical-align:top}.key th{background:#f2f2f2}.shot{width:100%;border:1px solid #ddd;background-size:100% 100%;box-sizing:border-box}${options.css ?? ""}</style></head><body><h1>UI visual evidence</h1><p><strong>Report format v${escape(report.version ?? "unversioned")}</strong></p><p>Base: <code>${escape(report.base)}</code><br>Proposed: <code>${escape(report.head)}</code>${pullLine}</p><p>${report.pairs.length} captures · ${report.seconds.toFixed(1)} seconds for capture and comparison · Chromium ${escape(report.browser)}</p>${started === undefined ? "" : `<p>Run started ${escape(started)}</p>`}<p>${escape(diffLegend)}</p><p>${escape(storyDefinition)}</p><table class="key"><thead><tr><th>Tag</th><th>Meaning</th></tr></thead><tbody>${labelKey.map(([tag, meaning]) => `<tr><td>${tagMarkup(tag, escape)}</td><td>${escape(meaning)}</td></tr>`).join("")}</tbody></table>${screenSummary(report.pairs) ? `<p>${escape(screenSummary(report.pairs))}</p>` : ""}<p>Pixel changes are evidence for human review, not an approval gate. Unchanged captures are collapsed; open one to see what the scene looks like.${linkImages ? " Click an image to inspect it at full size." : ""}</p>${selectionNote}<p>${escape(coverageLine(report))}</p>${problemList}${skippedList}${sections.join("\n")}</body></html>`;
}
