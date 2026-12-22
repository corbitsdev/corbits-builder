import { join } from "node:path";
import { FORM_FACTOR, heldAndLacking, WEB_APP } from "@corbits-builder/plugin";
import type { DesignFormFactor } from "@corbits-builder/schemas/artifact";
import type { Core } from "../core/runtime.ts";
import { readFiled } from "./files.ts";
import type { ArtifactVersion, RunRecord } from "./project-types.ts";
import { safeWriteInside, type SessionContext } from "./shared.ts";

// A design for form factors is one ordinary design whose screens sit in a folder for each form
// factor, form-factors/<key>/. Its designer makes all of them; Builder writes its overview page, and each
// filed version names the form factors it holds.

type Files = Record<string, Uint8Array>;

/** The project's form factors set against its design; undefined when it saved none. */
export async function heldAndLackingOf(session: SessionContext) {
  const { values } = session.project.data;
  if ((values[FORM_FACTOR] ?? null) === null) return undefined;
  const known = await session.catalog.builtInFormFactors?.();
  const design = session.listed().find(({ kind }) => kind === "design");
  return known && heldAndLacking(values, known, design);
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
  { files, formFactors: held }: ArtifactVersion,
  formFactors: readonly DesignFormFactor[],
): Promise<Files> {
  const filed: Files = files ? await readFiled(core, files) : {};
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
  version: ArtifactVersion,
  formFactors: readonly DesignFormFactor[],
  start: string,
): Promise<Files | undefined> {
  if (formFactors.length > 0) return filesHeld(core, version, formFactors);
  if (!version.files || !version.formFactors) return undefined;
  return webPageFrom(await readFiled(core, version.files), start);
}

// The page the design opens on: every form factor in a plain box of its first size.
function overviewPage(title: string, formFactors: readonly DesignFormFactor[]) {
  const boxes = formFactors
    .map(({ key, label, sizes: [size] }) => {
      const width = String(size?.width ?? 0);
      const height = String(size?.height ?? 0);
      return `<section><h2>${Bun.escapeHTML(label)} <small>${width}x${height}</small></h2><iframe title="${Bun.escapeHTML(label)}" src="${pageOf(key)}" width="${width}" height="${height}"></iframe></section>`;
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

/**
 * Readies a design's folder to be filed for the form factors its designer was started for, or with
 * no designer those it already held, and says what it holds of each. A page left as Builder handed it
 * out is no design. Undefined when there are no form factors.
 */
export async function readyDesign(
  session: SessionContext,
  folder: string,
  title: string,
  run: RunRecord | undefined,
  prior: ArtifactVersion | undefined,
): Promise<{ says: string; holds: DesignFormFactor[] } | undefined> {
  const formFactors = run?.formFactors ?? prior?.formFactors ?? [];
  if (formFactors.length === 0) return undefined;
  const files = await filesIn(folder);
  const handed = run?.formFactors
    ? await filesIn(join(session.workspaceOf(run), ".inputs", "start"))
    : {};
  const before = prior ? await filesHeld(session.core, prior, formFactors) : {};
  const holds = formFactors.filter(
    ({ key }) => !Bun.deepEquals(files[pageOf(key)], handed[pageOf(key)]),
  );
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
    const shots = Object.keys(files).filter((path) =>
      path.startsWith(`.shots/${key}__`),
    );
    return `- ${name}: ${state}; screens: ${screens.map(([, screen]) => screen).join(", ") || "none"}; pictures: ${String(shots.length)}.`;
  });
  const stray = Object.keys(files).filter(
    (path) =>
      path.startsWith(".shots/") &&
      !formFactors.some(({ key }) => isOf(key)(path)),
  );
  if (stray.length > 0)
    lines.push(
      `- Pictures of no form factor: ${stray.join(", ")}. Each belongs at ${formFactors.map(({ key }) => `.shots/${key}__<screen>.png`).join(" or ")}.`,
    );
  await safeWriteInside(folder, "index.html", overviewPage(title, holds));
  return { says: `Its form factors:\n${lines.join("\n")}`, holds };
}
