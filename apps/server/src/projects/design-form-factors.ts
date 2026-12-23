import { join } from "node:path";
import { heldAndLacking, sizesText, WEB_APP } from "@corbits-builder/plugin";
import type { DesignFormFactor } from "@corbits-builder/schemas/artifact";
import type { Core } from "../core/runtime.ts";
import { readFiled } from "./files.ts";
import type {
  ArtifactVersion,
  RunRecord,
  VersionFiles,
} from "./project-types.ts";
import { safeWriteInside } from "@corbits-builder/isolation/safe-files";
import type { SessionContext } from "./shared.ts";

// A design for form factors is one ordinary design whose screens sit in a folder for each form
// factor, form-factors/<key>/. Its designer makes all of them; Builder writes its overview page, and each
// filed version names the form factors it holds.

type Files = Record<string, Uint8Array>;

/** The project's form factors set against its design; undefined when it saved none. */
export async function heldAndLackingOf(session: SessionContext) {
  const { values } = session.project.data;
  const known = await session.catalog.builtInFormFactors?.();
  const design = session.project.data.artifacts
    .find(({ kind }) => kind === "design")
    ?.versions.at(-1);
  return known && heldAndLacking(values, known, design && (design.files ?? {}));
}

const pageOf = (key: string) => `form-factors/${key}/index.html`;

const isOf = (key: string) => (path: string) =>
  path.startsWith(`form-factors/${key}/`) || path.startsWith(`.shots/${key}__`);

const textOf = (bytes: Uint8Array | undefined) =>
  new TextDecoder().decode(bytes);

// The page with its links to one stylesheet pointed at another, in either quotes, with ./ or not.
const relink = (page: Uint8Array, from: string, to: string) =>
  Buffer.from(
    textOf(page).replace(
      new RegExp(`(href=["'])(?:\\./)?${RegExp.escape(from)}(?=["'])`, "g"),
      `$1${to}`,
    ),
  );

async function filesIn(folder: string): Promise<Files> {
  const files: Files = {};
  for await (const path of new Bun.Glob("**/*").scan({
    cwd: folder,
    dot: true,
  }))
    files[path] = await Bun.file(join(folder, path)).bytes();
  return files;
}

// A web page's files as the web app's folder of a design for form factors.
function webAppFrom(files: Files): Files {
  return Object.fromEntries(
    Object.entries(files).map(([path, bytes]) => {
      if (path === "tokens.css" || path === "DESIGN.md") return [path, bytes];
      if (path.startsWith(".shots/"))
        return [`.shots/${WEB_APP}__${path.slice(".shots/".length)}`, bytes];
      return [
        `form-factors/${WEB_APP}/${path}`,
        path === "index.html"
          ? relink(bytes, "tokens.css", "../../tokens.css")
          : bytes,
      ];
    }),
  );
}

// The reverse, once the project is for a web page alone: the web app's screens, or without any the
// files a first web page starts from, in the design's own look.
async function webPageFrom(files: Files, start: string): Promise<Files> {
  const look = files["tokens.css"];
  if (files[pageOf(WEB_APP)] === undefined)
    return {
      ...(await filesIn(start)),
      ...(look === undefined ? {} : { "tokens.css": look }),
    };
  const page: Files = {};
  for (const [path, bytes] of Object.entries(files)) {
    if (path === "tokens.css" || path === "DESIGN.md") page[path] = bytes;
    else if (path === pageOf(WEB_APP))
      page["index.html"] = relink(bytes, "../../tokens.css", "tokens.css");
    else if (isOf(WEB_APP)(path))
      page[
        path
          .replace(`form-factors/${WEB_APP}/`, "")
          .replace(`.shots/${WEB_APP}__`, ".shots/")
      ] = bytes;
  }
  return page;
}

// What a filed design holds of these form factors, each in its folder, beside the look they share.
async function filesHeld(
  core: Core,
  files: VersionFiles,
  formFactors: readonly DesignFormFactor[],
): Promise<Files> {
  const filed: Files = await readFiled(core, files);
  const held = files.formFactors;
  const keys = held?.map(({ key }) => key) ?? [WEB_APP];
  const wanted = formFactors.filter(({ key }) => keys.includes(key));
  return Object.fromEntries(
    Object.entries(held ? filed : webAppFrom(filed)).filter(
      ([path]) =>
        path !== "index.html" &&
        (!/^(?:form-factors|\.shots)\//.test(path) ||
          wanted.some(({ key }) => isOf(key)(path))),
    ),
  );
}

/**
 * A filed design's files as its next pass starts from them, for a designer of these form factors:
 * the folders of the ones it still names, and none of a removed one. start is the folder a first
 * web page starts from, for a pass without form factors. Undefined when the design and the pass are
 * both for no form factor, whose files stay as they are.
 */
export async function carriedDesign(
  core: Core,
  files: VersionFiles,
  formFactors: readonly DesignFormFactor[],
  start: string,
): Promise<Files | undefined> {
  if (formFactors.length > 0) return filesHeld(core, files, formFactors);
  if (!files.formFactors) return undefined;
  return webPageFrom(await readFiled(core, files), start);
}

// The page the design opens on: every form factor in a plain box of its first size. It names each with
// all its sizes and marks its frame, so a design for other sizes or in another frame is another
// version of the folder, as of the design.
function overviewPage(title: string, formFactors: readonly DesignFormFactor[]) {
  const boxes = formFactors
    .map(({ key, label, sizes, frame }) => {
      const [size] = sizes;
      const width = String(size?.width ?? 0);
      const height = String(size?.height ?? 0);
      const framed =
        frame === undefined
          ? ""
          : ` data-frame="${Bun.hash(JSON.stringify([frame.html, frame.width, frame.height, frame.left, frame.top, frame.radius ?? 0])).toString(36)}"`;
      return `<section${framed}><h2>${Bun.escapeHTML(label)} <small>${sizesText(sizes)}</small></h2><iframe title="${Bun.escapeHTML(label)}" src="${pageOf(key)}" width="${width}" height="${height}"></iframe></section>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${Bun.escapeHTML(title)}</title>
<link rel="stylesheet" href="tokens.css">
<style>
body{margin:0;font:14px/1.5 system-ui,sans-serif}
main{display:flex;flex-wrap:wrap;gap:32px;padding:32px;align-items:flex-start}
h2{margin:0 0 8px;font-size:14px;font-weight:600}small{font-weight:400;opacity:.6}
iframe{border:1px solid color-mix(in srgb,currentColor 20%,transparent);max-width:100%;background:#fff}
</style>
<main>
${boxes}
</main>
</html>
`;
}

async function pageIn(folder: string, at: string) {
  const page = Bun.file(join(folder, at));
  return (await page.exists()) ? (await page.text()).trim() : undefined;
}

/**
 * Readies a design's folder to be filed and says what it holds of each form factor: one whose page has
 * something of its own, not one with no page or the page Builder handed out. They are the ones its
 * designer was started for. An agent started for none, such as one that finishes a stopped designer's
 * work, takes the last designer's, and a folder of no run those the design already held. Undefined for
 * one web page, and why there is nothing to file when no page was designed.
 */
export async function readyDesign(
  session: SessionContext,
  folder: string,
  title: string,
  run: RunRecord | undefined,
  prior: ArtifactVersion | undefined,
): Promise<{ says: string; holds: DesignFormFactor[] } | string | undefined> {
  const designer = run?.formFactors
    ? run
    : session.project.data.runs.findLast((each) => each.formFactors);
  const held = prior?.files?.formFactors;
  const formFactors = run
    ? (designer?.formFactors ?? held)
    : (held ?? designer?.formFactors);
  if (formFactors === undefined) return undefined;
  // None is the web app alone, whose page is the design's root.
  const paths = formFactors.map(({ key }) => pageOf(key));
  if (paths.length === 0) paths.push("index.html");
  const pagesIn = (from: string) =>
    Promise.all(paths.map((at) => pageIn(from, at)));
  const pages = await pagesIn(folder);
  // Another agent's design with none of these pages is one web page, as in a project with none saved.
  const known = run?.formFactors ?? held;
  if (known === undefined && pages.every((page) => page === undefined))
    return undefined;
  const handed = designer
    ? await pagesIn(join(session.workspaceOf(designer), ".inputs", "start"))
    : [];
  const designed = pages.map((page, i) => Boolean(page) && page !== handed[i]);
  // The coordinator only reads an agent's folder, so that agent makes the change.
  const then = run
    ? `Only ${run.runId} changes its folder: continue it if it paused, or ask for the design again under the same label, with these paths. Then save what it leaves.`
    : "Put them there, then save it again.";
  if (!designed.includes(true))
    return `Nothing to save: this design has no screens yet. They belong in ${paths.join(" or ")}. ${then}`;
  if (formFactors.length === 0) return undefined;
  const files = await filesIn(folder);
  const holds = formFactors.filter((_, i) => designed[i]);
  const shotsOf = (key: string) =>
    Object.keys(files).filter((path) => path.startsWith(`.shots/${key}__`));
  const stray = Object.keys(files).filter(
    (path) =>
      path.startsWith(".shots/") &&
      !formFactors.some(({ key }) => isOf(key)(path)),
  );
  // The person reviews the pictures, so a form factor with none has nothing to review.
  const bare = holds.filter(({ key }) => shotsOf(key).length === 0);
  if (bare.length > 0)
    return `Nothing to save: ${bare.map(({ label, key }) => `${label} (${key})`).join(" and ")} ${bare.length === 1 ? "has" : "have"} no pictures for the person to review. ${stray.length > 0 ? `These are of no form factor: ${stray.join(", ")}. ` : ""}One of each screen belongs at ${bare.map(({ key }) => `.shots/${key}__<screen>.png`).join(" or ")}. ${then}`;
  const before = prior?.files
    ? await filesHeld(session.core, prior.files, formFactors)
    : {};
  const lines = formFactors.map((factor) => {
    const { key, label } = factor;
    const name = `${label} (${key})`;
    if (!holds.includes(factor)) return `- ${name}: not designed yet.`;
    const changed = Object.keys({ ...files, ...before }).some(
      (path) => isOf(key)(path) && !Bun.deepEquals(files[path], before[path]),
    );
    const state =
      before[pageOf(key)] === undefined
        ? "new"
        : `${changed ? "changed since" : "as in"} version ${String(prior?.version)}`;
    const screens = [
      ...textOf(files[pageOf(key)]).matchAll(
        /<section[^>]*\bdata-screen="([^"]+)"/g,
      ),
    ];
    return `- ${name}: ${state}; screens: ${screens.map(([, screen]) => screen).join(", ") || "none"}; pictures: ${String(shotsOf(key).length)}.`;
  });
  if (stray.length > 0)
    lines.push(
      `- Pictures of no form factor: ${stray.join(", ")}. Each belongs at ${formFactors.map(({ key }) => `.shots/${key}__<screen>.png`).join(" or ")}.`,
    );
  await safeWriteInside(folder, "index.html", overviewPage(title, holds));
  return { says: `Its form factors:\n${lines.join("\n")}`, holds };
}
