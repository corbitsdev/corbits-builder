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
import type { FilesAddress } from "@corbits-builder/schemas/artifact";
import { downloadName } from "@corbits-builder/schemas/download-name";
import { zip } from "@corbits/zip";
import { type } from "arktype";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  blobs,
  drizzleDb,
  folderVersions,
  getBlobs,
  readBlob,
} from "../db/db.ts";
import { env, readEnv, readPort } from "../db/environment.ts";
import {
  attachment,
  isDigits,
  isLexicallyInside,
  safeReadInside,
  safeWriteInside,
} from "./shared.ts";

/** One version of a filed folder. */
export type FiledFolder = { id: string; version: number };

const ErrnoError = type({ code: "string" });
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "::1",
]);
const ListingSchema = type.Record("string", "string");
const FolderVersionRow = type({
  version: "number.integer",
  projectId: "string",
  files: ListingSchema,
});
const FilesRow = type({
  files: ListingSchema,
});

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

const SHOT = /^\.shots\/[\w-]+(?:\/[\w-]+)?\.png$/;
const isRootShot = (path: string) => path.startsWith(".shots/");

const blobKey = (sha256: string) => `file:${sha256}`;
const sha256Of = (bytes: Uint8Array) =>
  new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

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
  projectId: string,
  folder: string,
  of?: string,
): Promise<FiledFolder> {
  const root = await realpath(folder);
  const listing: Record<string, string> = {};
  const fileBlobs = new Map<string, Buffer>();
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
    const sha256 = sha256Of(bytes);
    const key = blobKey(sha256);
    if (!fileBlobs.has(key)) {
      fileBlobs.set(
        key,
        Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      );
    }
    listing[relative(root, path).split(sep).join("/")] = sha256;
  }
  if (Object.keys(listing).length === 0)
    throw new Error(`${folder} has no files to file`);
  const id = of ?? crypto.randomUUID();
  return drizzleDb.transaction((tx) => {
    const rawLast = tx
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
    const last = rawLast ? FolderVersionRow.assert(rawLast) : undefined;
    if (last && last.projectId !== projectId)
      throw new Error(`${id} is not an output of ${projectId}`);
    if (last && sameListing(last.files, listing))
      return { id, version: last.version };
    // Insert content-addressed blobs inside the same transaction as folderVersions
    // so concurrent project deletions cannot delete unreferenced blobs mid-filing.
    for (const [key, bytes] of fileBlobs) {
      tx.insert(blobs)
        .values({ key, bytes })
        .onConflictDoNothing({ target: blobs.key })
        .run();
    }
    const version = (last?.version ?? 0) + 1;
    tx.insert(folderVersions)
      .values({ id, version, projectId, files: listing })
      .run();
    return { id, version };
  });
}

function sameListing(a: Record<string, string>, b: Record<string, string>) {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
}

/** Key identifying a filed folder version in batch lookups. */
export const folderKey = ({ id, version }: FiledFolder) =>
  `${id}\0${String(version)}`;

function withoutRootShots(
  listing: Record<string, string>,
): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [path, sha256] of Object.entries(listing)) {
    if (!isRootShot(path)) kept[path] = sha256;
  }
  return kept;
}

function shotsInListing(listing: Record<string, string>): string[] {
  return Object.keys(listing)
    .filter((path) => SHOT.test(path))
    .sort();
}

async function listingOf({
  id,
  version,
}: FiledFolder): Promise<Record<string, string> | undefined> {
  const [row] = await drizzleDb
    .select({ files: folderVersions.files })
    .from(folderVersions)
    .where(and(eq(folderVersions.id, id), eq(folderVersions.version, version)));
  return row ? FilesRow.assert(row).files : undefined;
}

/** Screenshots filed with a design folder version, or `{}` when none are filed. */
export async function filedShots(
  filed: FiledFolder,
): Promise<Pick<FilesAddress, "shots">> {
  const listing = await listingOf(filed);
  const shots = listing ? shotsInListing(listing) : [];
  return shots.length > 0 ? { shots } : {};
}

/** Screenshots filed across design folder versions, keyed by `folderKey`, in one query. */
export async function shotsByFolder(
  folders: readonly FiledFolder[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (folders.length === 0) return map;
  const wanted = new Set(folders.map(folderKey));
  const ids = [...new Set(folders.map(({ id }) => id))];
  const rows = await drizzleDb
    .select({
      id: folderVersions.id,
      version: folderVersions.version,
      files: folderVersions.files,
    })
    .from(folderVersions)
    .where(inArray(folderVersions.id, ids));
  for (const row of rows) {
    const key = folderKey(row);
    if (!wanted.has(key)) continue;
    const shots = shotsInListing(FilesRow.assert(row).files);
    if (shots.length > 0) map.set(key, shots);
  }
  return map;
}

async function bytesOf(sha256: string): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = await readBlob(blobKey(sha256));
  if (!bytes) throw new Error(`file ${sha256} is missing`);
  return bytes;
}

async function readListingFiles(
  listing: Record<string, string>,
): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const entries = Object.entries(listing);
  const loaded = await getBlobs(entries.map(([, sha256]) => blobKey(sha256)));
  const files: Record<string, Uint8Array<ArrayBuffer>> = {};
  for (const [path, sha256] of entries) {
    const bytes = loaded.get(blobKey(sha256));
    if (!bytes) throw new Error(`file ${sha256} is missing`);
    files[path] = bytes;
  }
  return files;
}

/** Every file of one version, by its path in the folder. */
export async function readFiled(
  filed: FiledFolder,
  options?: { excludeShots?: boolean },
): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const listing = await listingOf(filed);
  if (!listing)
    throw new Error(`${filed.id} has no version ${String(filed.version)}`);
  return readListingFiles(
    options?.excludeShots ? withoutRootShots(listing) : listing,
  );
}

/** Writes one version's files under `target`, as an agent's workspace starts from it. */
export async function unpackFolder(
  filed: FiledFolder,
  target: string,
  options?: { excludeShots?: boolean },
) {
  for (const [path, bytes] of Object.entries(await readFiled(filed, options))) {
    await safeWriteInside(target, path, bytes);
  }
}

/**
 * The next version of a saved folder with each named file changed from its text in `saved`, or why
 * an edit was refused: a path outside the folder, or the plugin's own error.
 */
export async function editFolder(
  projectId: string,
  saved: FiledFolder,
  edit: Readonly<Record<string, (text: string | undefined) => string>>,
): Promise<FiledFolder | string> {
  const scratch = await mkdtemp(join(tmpdir(), "builder-edit-"));
  try {
    // Drop stale .shots/ from earlier versions so edits never preserve outdated screenshots.
    await unpackFolder(saved, scratch, { excludeShots: true });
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
    return await fileFolder(projectId, scratch, saved.id);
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
export async function serveFiles(port = PORT) {
  const host = env.HOST ?? "127.0.0.1";
  const loopback = LOOPBACK_HOSTS.has(host);
  const primary = Bun.serve({
    port,
    hostname: loopback ? "127.0.0.1" : host,
    fetch: serve,
    error: filesError,
  });
  let ipv6: ReturnType<typeof Bun.serve> | undefined;
  if (loopback) {
    try {
      ipv6 = Bun.serve({
        port: primary.port,
        hostname: "::1",
        fetch: serve,
        error: filesError,
      });
    } catch (cause: unknown) {
      const parsed = ErrnoError(cause);
      const noIpv6 =
        !(parsed instanceof type.errors) &&
        ["EADDRNOTAVAIL", "EAFNOSUPPORT", "EPROTONOSUPPORT"].includes(
          parsed.code,
        );
      if (!noIpv6) {
        await primary.stop(true);
        throw cause;
      }
    }
  }
  return {
    port: primary.port,
    hostname: primary.hostname,
    url: primary.url,
    async stop(closeActiveConnections?: boolean): Promise<void> {
      await Promise.all([
        ipv6?.stop(closeActiveConnections),
        primary.stop(closeActiveConnections),
      ]);
    },
  };
}

function decodeSegment(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

async function serve(request: Request): Promise<Response> {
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
  const listing = await listingOf(filed);
  if (!listing) return notFound();
  const path = decodeSegment(segments.slice(2).join("/"));
  if (path === undefined) return badRequest();
  const wanted = path === "" || path.endsWith("/") ? `${path}index.html` : path;
  const sha256 = listing[wanted];
  if (sha256 !== undefined)
    return new Response(await bytesOf(sha256), {
      headers: { ...FILED, "content-type": contentType(wanted) },
    });
  if (listing[`${path}/index.html`] !== undefined)
    return moved(`${url.pathname}/`);
  if (path === "") return listPage(listing);
  return notFound();
}

const badRequest = () =>
  new Response("Bad Request", { status: 400, headers: HEADERS });
const notFound = () =>
  new Response("Not filed.", { status: 404, headers: HEADERS });
const moved = (location: string) =>
  new Response(null, { status: 301, headers: { ...HEADERS, location } });

function contentType(path: string) {
  const type = Bun.file(path).type;
  return type.startsWith("text/") && !type.includes("charset")
    ? `${type};charset=utf-8`
    : type;
}

// A folder with no index.html opens on the list of its files.
function listPage(listing: Record<string, string>) {
  const items = Object.keys(listing)
    .sort()
    .map(
      (path) =>
        `<li><a href="${Bun.escapeHTML(path.split("/").map(encodeURIComponent).join("/"))}">${Bun.escapeHTML(path)}</a></li>`,
    )
    .join("");
  return new Response(
    `<!doctype html><meta charset="utf-8"><ul>${items}</ul>`,
    {
      headers: { ...FILED, "content-type": "text/html;charset=utf-8" },
    },
  );
}

async function zipOf(filed: FiledFolder, name: string | null) {
  const listing = await listingOf(filed);
  if (!listing) return notFound();
  const files = await readListingFiles(withoutRootShots(listing));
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
