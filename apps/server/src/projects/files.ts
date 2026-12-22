import {
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { serveLoopback } from "@corbits-builder/isolation/host";
import {
  FormFactor,
  type FilesAddress,
} from "@corbits-builder/schemas/artifact";
import { downloadName } from "@corbits-builder/schemas/download-name";
import { zip } from "@corbits/zip";
import { type } from "arktype";
import { and, desc, eq, sql } from "drizzle-orm";
import { BlobDescriptor, bytes } from "../core/attachment.ts";
import { builderModule, type Core } from "../core/runtime.ts";
import { drizzleDb, folderVersions } from "../db/db.ts";
import { env, readEnv, readPort } from "../db/environment.ts";
import { readProjectBytes, readRunBytes } from "./project.ts";
import {
  attachment,
  isDigits,
  isLexicallyInside,
  safeReadInside,
  safeWriteInside,
} from "./shared.ts";

/** One version of a filed folder. */
export type FiledFolder = {
  id: string;
  version: number;
};

type StoredFile = typeof StoredFile.infer;
type Listing = Record<string, StoredFile>;
type FolderFile = { sha256: string; bytes: Uint8Array };

// Core salts each blob, so the content's own hash is kept beside its descriptor to tell an unchanged file.
const StoredFile = BlobDescriptor.merge({ sha256: "string" });
const ListingSchema = type.Record("string", StoredFile);
const FolderVersionRow = type({
  version: "number.integer",
  projectId: "string",
  files: ListingSchema,
});
const FolderFiledEvent = type({ data: { files: BlobDescriptor.array() } });
// Keep each folderFiled input well below Core's 256 KiB event envelope ceiling even for large folders.
const FOLDER_BATCH_SIZE = 256;

// Files is served on an origin of its own: a filed page's scripts must not share the interface's
// origin. A port alone is a different origin but not a different site, so the server's cookie would
// still ride along; the CSP sandbox below gives every page an opaque origin besides, which has no
// cookies and makes every request it sends cross-site.
const PORT = readPort("FILES_PORT", readPort("PORT", 8100) + 1);
const ORIGIN = readEnv("FILES_ORIGIN") ?? `http://localhost:${String(PORT)}`;

const SELF = `'self' ${ORIGIN}`;
// No allow-same-origin, allow-top-navigation or allow-popups: a page runs, but cannot read a
// cookie, move the interface, or open the server in a window that would carry the person's session.
const POLICY = [
  "sandbox allow-scripts allow-forms allow-modals allow-downloads",
  `default-src ${SELF}`,
  `script-src ${SELF} 'unsafe-inline' 'unsafe-eval' https:`,
  `style-src ${SELF} 'unsafe-inline' https:`,
  `img-src ${SELF} data: blob: https:`,
  `font-src ${SELF} data: https:`,
  `media-src ${SELF} data: blob: https:`,
  `connect-src ${SELF}`,
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

// A sandboxed page's origin is opaque, so even its own folder is another origin to it: a page that
// fetches its data needs this. Files carries no credentials, so any origin may read what it serves.
const HEADERS = {
  "access-control-allow-origin": "*",
  "content-security-policy": POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
// A version never changes once filed.
const FILED = {
  ...HEADERS,
  "cache-control": "private, max-age=31536000, immutable",
};

// A screen, its state if any, and the size it was taken at when that is not the default.
const SHOT = /^\.shots\/[\w-]+(?:\/[\w-]+)?(?:@[\w-]+)?\.png$/;
const FORM_FACTORS = "form-factor.json";
const FormFactorsFile = type("string.json.parse").to(
  FormFactor.array().atLeastLength(1),
);
const IMAGE_FILE = /\.(?:png|jpe?g|webp|gif|avif|svg)$/i;

function isRootShot(path: string) {
  return path.startsWith(".shots/");
}

function sha256Of(bytes: Uint8Array) {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

/** Where version `version` of output `id` is served, and its zip, named for the person's title. */
export function filesAddress(
  { id, version }: FiledFolder,
  name?: string,
): FilesAddress {
  const base = `${ORIGIN}/${encodeURIComponent(id)}/${String(version)}`;
  const query =
    name === undefined ? "" : `?${new URLSearchParams({ name }).toString()}`;
  return { url: `${base}/`, download: `${base}.zip${query}` };
}

/**
 * Stores every file under `folder` as the next version of output `of`, or as version 1 of a new
 * output. A folder exactly like the latest version files no new one.
 */
export async function fileFolder(
  core: Core,
  projectId: string,
  folder: string,
  of?: string,
): Promise<FiledFolder> {
  const root = await realpath(folder);
  const found = new Map<string, FolderFile>();
  for (const entry of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    const path = join(entry.parentPath, entry.name);
    const real = await realpath(path);
    // An agent's folder is its own: a link out of it would file the host's files.
    if (!real.startsWith(root + sep))
      throw new Error(`${relative(root, path)} points outside ${folder}`);
    // A link to a folder inside it adds nothing: that folder's files are listed where they are.
    if (entry.isSymbolicLink() && !(await stat(real)).isFile()) continue;
    const bytes = await readFile(real);
    found.set(relative(root, path).split(sep).join("/"), {
      sha256: sha256Of(bytes),
      bytes,
    });
  }
  if (found.size === 0) throw new Error(`${folder} has no files to file`);
  const id = of ?? crypto.randomUUID();
  const last = latestVersion(id);
  if (last && last.projectId !== projectId)
    throw new Error(`${id} is not an output of ${projectId}`);
  if (last && sameFiles(last.files, found))
    return { id, version: last.version };
  const files = await storeFiles(core, projectId, found, last?.files);
  // Read again, with no await before the insert: another save may have filed while the bytes stored.
  const version = (latestVersion(id)?.version ?? 0) + 1;
  drizzleDb
    .insert(folderVersions)
    .values({ id, version, projectId, files })
    .run();
  return { id, version };
}

function latestVersion(id: string) {
  const row = drizzleDb
    .select({
      version: folderVersions.version,
      projectId: folderVersions.projectId,
      files: folderVersions.files,
    })
    .from(folderVersions)
    .where(eq(folderVersions.id, id))
    .orderBy(desc(folderVersions.version))
    .limit(1)
    .get();
  return row ? FolderVersionRow.assert(row) : undefined;
}

function sameFiles(listing: Listing, found: ReadonlyMap<string, FolderFile>) {
  const entries = Object.entries(listing);
  return (
    entries.length === found.size &&
    entries.every(([path, file]) => found.get(path)?.sha256 === file.sha256)
  );
}

/** Puts each file's bytes in the project's run via Core's `bytes()`, reusing blobs the last version already has. */
async function storeFiles(
  core: Core,
  projectId: string,
  found: ReadonlyMap<string, FolderFile>,
  last: Listing = {},
): Promise<Listing> {
  const held = new Map<string, BlobDescriptor>();
  for (const { sha256, blob, mediaType, size } of Object.values(last))
    held.set(sha256, { blob, mediaType, size });
  const missing: { sha256: string; bytes: Uint8Array }[] = [];
  const queued = new Set<string>();
  for (const { sha256, bytes: content } of found.values()) {
    if (held.has(sha256) || queued.has(sha256)) continue;
    queued.add(sha256);
    missing.push({ sha256, bytes: content });
  }
  if (missing.length > 0) {
    const runId = await core.findProjectRun(projectId);
    if (!runId) throw new Error(`${projectId} has no run to keep files in`);
    for (let offset = 0; offset < missing.length; offset += FOLDER_BATCH_SIZE) {
      const batch = missing.slice(offset, offset + FOLDER_BATCH_SIZE);
      const committed = await core.commitInput(
        runId,
        builderModule.inputs.folderFiled(
          {
            files: batch.map(({ bytes: content }) =>
              bytes(content, "application/octet-stream"),
            ),
          },
          { id: `folder-filed:${crypto.randomUUID().slice(0, 12)}` },
        ),
      );
      const filed = FolderFiledEvent.assert(committed.data);
      for (const [index, entry] of batch.entries()) {
        const descriptor = filed.data.files[index];
        if (!descriptor)
          throw new Error(`Core returned no descriptor for ${entry.sha256}`);
        held.set(entry.sha256, descriptor);
      }
    }
  }
  const listing: Listing = {};
  for (const [path, { sha256 }] of found) {
    const descriptor = held.get(sha256);
    if (!descriptor) throw new Error(`Missing blob descriptor for ${path}`);
    listing[path] = { sha256, ...descriptor };
  }
  return listing;
}

/** Key identifying a filed folder version in batch lookups. */
export function folderKey({ id, version }: FiledFolder) {
  return `${id}\0${String(version)}`;
}

function withoutRootShots(listing: Listing): Listing {
  const kept: Listing = {};
  for (const [path, file] of Object.entries(listing)) {
    if (!isRootShot(path)) kept[path] = file;
  }
  return kept;
}

function shotsInListing(listing: Listing): string[] {
  return Object.keys(listing)
    .filter((path) => SHOT.test(path))
    .sort();
}

/** One version's files, and the project whose run holds their bytes. */
async function listingOf({
  id,
  version,
}: FiledFolder): Promise<{ projectId: string; listing: Listing } | undefined> {
  const [row] = await drizzleDb
    .select({
      projectId: folderVersions.projectId,
      files: folderVersions.files,
    })
    .from(folderVersions)
    .where(and(eq(folderVersions.id, id), eq(folderVersions.version, version)));
  if (!row) return undefined;
  return {
    projectId: row.projectId,
    listing: ListingSchema.assert(row.files),
  };
}

/** What a design folder says of itself beside its address: its screenshots and its form factors. */
type DesignFacts = Pick<FilesAddress, "shots" | "formFactors" | "screens">;

async function formFactorsIn(
  core: Core,
  projectId: string,
  listing: Listing,
): Promise<DesignFacts> {
  const textOf = async (path: string) => {
    const file = listing[path];
    return (
      file && new TextDecoder().decode(await bytesOf(core, projectId, file))
    );
  };
  const saved = await textOf(FORM_FACTORS);
  if (saved === undefined) return {};
  const formFactors = FormFactorsFile(saved);
  // An agent writes the file, so a broken one leaves the design as one without form factors.
  if (formFactors instanceof type.errors) return {};
  if (formFactors.length === 1) return { formFactors };
  const screens: Record<string, string> = {};
  new HTMLRewriter()
    .on("section[data-screen][data-form-factor]", {
      element(section) {
        const screen = section.getAttribute("data-screen");
        const is = section.getAttribute("data-form-factor");
        if (screen && is) screens[screen] = is;
      },
    })
    .transform((await textOf("index.html")) ?? "");
  return { formFactors, screens };
}

/** What each design folder version says of itself, keyed by `folderKey`, listed in one query. */
export async function designFacts(
  core: Core,
  folders: readonly FiledFolder[],
): Promise<Map<string, DesignFacts>> {
  const map = new Map<string, DesignFacts>();
  if (folders.length === 0) return map;
  // One parameter keeps large lists within SQLite's bind limit.
  const pairs = JSON.stringify(folders.map(({ id, version }) => [id, version]));
  const rows = await drizzleDb
    .select({
      id: folderVersions.id,
      version: folderVersions.version,
      projectId: folderVersions.projectId,
      files: folderVersions.files,
    })
    .from(folderVersions)
    .where(sql`(${folderVersions.id}, ${folderVersions.version}) in (
      select json_extract(value, '$[0]'), json_extract(value, '$[1]')
      from json_each(${pairs})
    )`);
  for (const row of rows) {
    const listing = ListingSchema.assert(row.files);
    const shots = shotsInListing(listing);
    map.set(folderKey(row), {
      ...(shots.length > 0 ? { shots } : {}),
      ...(await formFactorsIn(core, row.projectId, listing)),
    });
  }
  return map;
}

async function bytesOf(
  core: Core,
  projectId: string,
  file: StoredFile,
): Promise<Uint8Array<ArrayBuffer>> {
  const raw = await readProjectBytes(core, projectId, file);
  if (!raw) throw new Error(`file ${file.blob} is missing`);
  return new Uint8Array(raw);
}

async function readListingFiles(
  core: Core,
  projectId: string,
  listing: Listing,
): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const entries = Object.entries(listing);
  if (entries.length === 0) return {};
  const runId = await core.findProjectRun(projectId);
  if (!runId) {
    const first = entries[0]?.[1];
    throw new Error(`file ${first?.blob ?? "unknown"} is missing`);
  }
  const files: Record<string, Uint8Array<ArrayBuffer>> = {};
  for (const [path, file] of entries) {
    const raw = await readRunBytes(core, runId, file);
    if (!raw) throw new Error(`file ${file.blob} is missing`);
    files[path] = new Uint8Array(raw);
  }
  return files;
}

/** Every file of one version, by its path in the folder. */
export async function readFiled(
  core: Core,
  filed: FiledFolder,
  options?: { excludeShots?: boolean },
): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const held = await listingOf(filed);
  if (!held)
    throw new Error(`${filed.id} has no version ${String(filed.version)}`);
  return readListingFiles(
    core,
    held.projectId,
    options?.excludeShots ? withoutRootShots(held.listing) : held.listing,
  );
}

/** Writes one version's files under `target`, as an agent's workspace starts from it. */
export async function unpackFolder(
  core: Core,
  filed: FiledFolder,
  target: string,
  options?: { excludeShots?: boolean },
) {
  const files = await readFiled(core, filed, options);
  for (const [path, bytes] of Object.entries(files)) {
    await safeWriteInside(target, path, bytes);
  }
}

/**
 * The next version of a saved folder with each named file changed from its text in `saved`, or why
 * an edit was refused: a path outside the folder, or the plugin's own error.
 */
export async function editFolder(
  core: Core,
  projectId: string,
  saved: FiledFolder,
  edit: Readonly<Record<string, (text: string | undefined) => string>>,
): Promise<FiledFolder | string> {
  const scratch = await mkdtemp(join(tmpdir(), "builder-edit-"));
  try {
    // Drop stale .shots/ from earlier versions so edits never preserve outdated screenshots.
    await unpackFolder(core, saved, scratch, { excludeShots: true });
    for (const [path, change] of Object.entries(edit)) {
      if (
        path.includes("\0") ||
        !isLexicallyInside(scratch, resolve(scratch, path))
      ) {
        return `${path} is outside the folder.`;
      }
      const existing = await safeReadInside(scratch, path);
      const before = existing ? new TextDecoder().decode(existing) : undefined;
      let after: string;
      try {
        after = change(before);
      } catch (cause) {
        return cause instanceof Error ? cause.message : String(cause);
      }
      await safeWriteInside(scratch, path, after);
    }
    return await fileFolder(core, projectId, scratch, saved.id);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

function filesError(cause: Error): Response {
  process.stderr.write(`Files server error: ${cause.stack ?? cause.message}\n`);
  return new Response("Internal server error.", {
    status: 500,
    headers: HEADERS,
  });
}

/** Serves every filed version on the Files origin. */
export async function serveFiles(core: Core, port = PORT) {
  return serveLoopback({
    port,
    hostname: env.HOST,
    fetch: (request) => serve(core, request),
    error: filesError,
  });
}

function decodeSegment(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

async function serve(core: Core, request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response("Files are read only.", {
      status: 405,
      headers: HEADERS,
    });
  const url = new URL(request.url);
  const segments = url.pathname.slice(1).split("/");
  const rawId = segments[0];
  const rawVersion = segments[1];
  if (!rawId || !rawVersion) return notFound();
  if (segments.length === 2 && rawVersion.endsWith(".zip")) {
    const versionText = rawVersion.slice(0, -4);
    if (!isDigits(versionText)) return notFound();
    const id = decodeSegment(rawId);
    if (id === undefined) return badRequest();
    return zipOf(
      core,
      { id, version: Number(versionText) },
      url.searchParams.get("name"),
    );
  }
  if (!isDigits(rawVersion)) return notFound();
  const id = decodeSegment(rawId);
  if (id === undefined) return badRequest();
  const filed = { id, version: Number(rawVersion) };
  // Without the slash, the page's relative links would resolve one folder up.
  if (segments.length === 2) return moved(`${url.pathname}/`);
  const held = await listingOf(filed);
  if (!held) return notFound();
  const { projectId, listing } = held;
  const path = decodeSegment(segments.slice(2).join("/"));
  if (path === undefined) return badRequest();
  const wanted = path === "" || path.endsWith("/") ? `${path}index.html` : path;
  const file = listing[wanted];
  if (file !== undefined)
    return new Response(await bytesOf(core, projectId, file), {
      headers: { ...FILED, "content-type": contentType(wanted) },
    });
  if (listing[`${path}/index.html`] !== undefined)
    return moved(`${url.pathname}/`);
  if (path === "") return listPage(listing);
  return notFound();
}

function badRequest() {
  return new Response("Bad Request", { status: 400, headers: HEADERS });
}

function notFound() {
  return new Response("Not filed.", { status: 404, headers: HEADERS });
}

function moved(location: string) {
  return new Response(null, { status: 301, headers: { ...HEADERS, location } });
}

function contentType(path: string) {
  const type = Bun.file(path).type;
  return type.startsWith("text/") && !type.includes("charset")
    ? `${type};charset=utf-8`
    : type;
}

// A folder with no index.html opens on its files: pictures inline, everything else as a link.
function listPage(listing: Listing) {
  const items = Object.keys(listing)
    .sort()
    .map((path) => {
      const href = Bun.escapeHTML(
        path.split("/").map(encodeURIComponent).join("/"),
      );
      const label = Bun.escapeHTML(path);
      return IMAGE_FILE.test(path)
        ? `<li><img src="${href}" alt="${label}" loading="lazy" style="max-width:100%"></li>`
        : `<li><a href="${href}">${label}</a></li>`;
    })
    .join("");
  return new Response(
    `<!doctype html><meta charset="utf-8"><style>body{margin:16px;font:14px/1.5 system-ui,sans-serif}ul{list-style:none;margin:0;padding:0;display:grid;gap:12px}</style><ul>${items}</ul>`,
    {
      headers: { ...HEADERS, "content-type": "text/html;charset=utf-8" },
    },
  );
}

async function zipOf(core: Core, filed: FiledFolder, name: string | null) {
  const held = await listingOf(filed);
  if (!held) return notFound();
  const files = await readListingFiles(
    core,
    held.projectId,
    withoutRootShots(held.listing),
  );
  const archive = await zip(
    Object.entries(files).map(([path, data]) => ({ path, data })),
  );
  const stem = downloadName(
    name ?? filed.id,
    [`v${String(filed.version)}`],
    filed.id,
  );
  return new Response(archive, {
    headers: {
      ...FILED,
      "content-type": "application/zip",
      "content-disposition": attachment(`${stem}.zip`),
    },
  });
}
