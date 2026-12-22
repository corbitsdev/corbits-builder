import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
  DESIGN_PARTS,
  designedFormFactors,
  designRecords,
  FORM_FACTOR,
  recordedParts,
  savedFormFactors,
  WEB_APP,
  type FormFactorPart,
} from "@corbits-builder/plugin";
import { readFiled } from "./files.ts";
import { safeWriteInside, type SessionContext } from "./shared.ts";

// A design for form factors is one ordinary design whose screens sit in a folder for each form
// factor, parts/<key>/. Its designer makes all of them; Builder writes its overview page and the
// record of which form factors each filed version holds.

type Files = Record<string, Uint8Array>;

/**
 * The form factors a design holds a folder for. None when the project saved none, or saved only the
 * web app: that design is one web page, laid out as it always was.
 */
export async function savedParts(
  session: SessionContext,
): Promise<readonly FormFactorPart[]> {
  const { values } = session.project.data;
  if ((values[FORM_FACTOR] ?? null) === null) return [];
  const known = await session.catalog.formFactors?.();
  const parts = known && savedFormFactors(values, known);
  return parts === undefined || typeof parts === "string" ? [] : parts;
}

/** The project's form factors set against its design; undefined when it saved none. */
export async function designedFor(session: SessionContext) {
  const { values } = session.project.data;
  if ((values[FORM_FACTOR] ?? null) === null) return undefined;
  const known = await session.catalog.formFactors?.();
  const design = session.listed().find(({ kind }) => kind === "design");
  return known && designedFormFactors(values, known, design);
}

const pageOf = (key: string) => `parts/${key}/index.html`;

const isOf = (key: string) => (path: string) =>
  path.startsWith(`parts/${key}/`) || path.startsWith(`.shots/${key}__`);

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
        `parts/${WEB_APP}/${path}`,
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
          .replace(`parts/${WEB_APP}/`, "")
          .replace(`.shots/${WEB_APP}__`, ".shots/")
      ] = bytes;
  }
  return page;
}

/**
 * A filed design's files as its next pass starts from them, now that the project is for these form
 * factors: the folders of the ones it still names, and none of a removed one. start is the folder a
 * first web page starts from, for a project now without form factors. Undefined when the
 * design and the project are both for no form factor, whose files stay as they are.
 */
export async function carriedDesign(
  session: SessionContext,
  version: { sha256: string; files: { id: string; version: number } },
  start = "",
): Promise<Files | undefined> {
  const parts = await savedParts(session);
  const held = recordedParts(session.project.data.values, version.sha256);
  if (parts.length === 0 && held === undefined) return undefined;
  const files: Files = await readFiled(session.core, version.files);
  if (parts.length === 0) return webPageFrom(files, start);
  const wanted = parts.map(({ key }) => isOf(key));
  return Object.fromEntries(
    Object.entries(held === undefined ? webAppFrom(files) : files).filter(
      ([path]) =>
        path !== "index.html" &&
        (!/^(?:parts|\.shots)\//.test(path) ||
          wanted.some((belongs) => belongs(path))),
    ),
  );
}

// The page the design opens on: every form factor in a plain box of its first size.
function overviewPage(title: string, parts: readonly FormFactorPart[]) {
  const boxes = parts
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

type Version = {
  version: number;
  sha256: string;
  files?: { id: string; version: number } | undefined;
};

/**
 * Readies a design's folder to be filed for the project's form factors, and says what it holds of
 * each, and which ones. A designer's pass that adds a form factor leaves the ones already designed as
 * they were, so unless it changed the look they share, Builder puts back any file of theirs it
 * touched. Holds none, and says nothing, when the project is for no form factor.
 */
export async function readyDesign(
  session: SessionContext,
  folder: string,
  title: string,
  prior: Version | undefined,
  byDesigner: boolean,
): Promise<{ says?: string; holds: readonly FormFactorPart[] }> {
  const parts = await savedParts(session);
  if (parts.length === 0) return { holds: [] };
  const files = await filesIn(folder);
  const before =
    (prior?.files &&
      (await carriedDesign(session, { ...prior, files: prior.files }))) ??
    {};
  const has = (of: Files, { key }: FormFactorPart) =>
    of[pageOf(key)] !== undefined;
  const differs = (path: string) => !Bun.deepEquals(files[path], before[path]);
  const adds = parts.some((part) => has(files, part) && !has(before, part));
  const keeps =
    byDesigner &&
    adds &&
    files["tokens.css"] !== undefined &&
    !differs("tokens.css");
  const lines: string[] = [];
  for (const part of parts) {
    const name = `${part.label} (${part.key})`;
    const had = has(before, part);
    if (!has(files, part) && !(keeps && had)) {
      lines.push(`- ${name}: not designed yet.`);
      continue;
    }
    const changed = Object.keys({ ...files, ...before }).filter(
      (path) => isOf(part.key)(path) && differs(path),
    );
    const at = `version ${String(prior?.version)}`;
    let state = "new";
    if (had)
      state = changed.length === 0 ? `as in ${at}` : `changed since ${at}`;
    if (keeps && had && changed.length > 0) {
      for (const path of changed) {
        const then = before[path];
        if (then === undefined) {
          await rm(join(folder, path), { force: true });
          delete files[path];
        } else {
          await safeWriteInside(folder, path, then);
          files[path] = then;
        }
      }
      state = `kept as in ${at}, without the changes this pass made to it while adding another form factor`;
    }
    const screens = [
      ...textOf(files[pageOf(part.key)]).matchAll(
        /<section[^>]*\bdata-screen="([^"]+)"/g,
      ),
    ];
    const shots = Object.keys(files).filter((path) =>
      path.startsWith(`.shots/${part.key}__`),
    );
    lines.push(
      `- ${name}: ${state}; screens: ${screens.map(([, screen]) => screen).join(", ") || "none"}; pictures: ${String(shots.length)}.`,
    );
  }
  const holds = parts.filter((part) => has(files, part));
  if (holds.length > 0)
    await safeWriteInside(folder, "index.html", overviewPage(title, holds));
  return { says: `Its form factors:\n${lines.join("\n")}`, holds };
}

/** Writes the record of the form factors a design version just filed holds. */
export async function recordDesign(
  session: SessionContext,
  {
    title,
    version,
    sha256,
  }: { title: string; version: number; sha256: string },
  holds: readonly FormFactorPart[],
) {
  const records = designRecords(session.project.data.values);
  // A web page filed over a design for form factors is recorded as holding none.
  if (
    holds.length === 0 &&
    !Object.values(records).some((record) => record.title === title)
  )
    return;
  const parts = holds.map(({ key, label, sizes }) => ({
    key,
    label,
    sizes: [...sizes],
  }));
  await session.project.record({
    type: "values.saved",
    values: {
      [DESIGN_PARTS]: { ...records, [sha256]: { title, version, parts } },
    },
  });
}
