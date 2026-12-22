import { isUtf8 } from "node:buffer";
import {
  addBundleFile,
  bundleContent,
  bundleFiles,
  type AppFiles,
} from "@corbits-builder/schemas/app-files";
import { AppBundle } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import { bytes, type BlobDescriptor } from "../core/attachment.ts";
import type { ArtifactVersion } from "./project-types.ts";

// A saved app version is a listing of its files and a pack: the bytes the version before it does
// not hold, back to back. A listing names a pack by the version that added it, so the project's log
// names every pack and its events stay small however many files the app has.

type ReadBlob = (blob: BlobDescriptor) => Promise<Uint8Array | undefined>;

const Listed = type({
  path: "string",
  sha256: "string",
  pack: "number.integer >= 0",
  at: "number.integer >= 0",
  size: "number.integer >= 0",
});
type Listed = typeof Listed.infer;
const Listing = type("string.json.parse").to(Listed.array());

const Bundle = type("string.json.parse").to(AppBundle);

const digest = (data: Uint8Array) =>
  new Bun.CryptoHasher("sha256").update(data).digest("base64url");

// Streamed, so the files are never also held joined together.
const compressed = (parts: readonly Uint8Array<ArrayBuffer>[]) =>
  bytes(
    new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        for (const part of parts) controller.enqueue(part);
        controller.close();
      },
    }).pipeThrough(new CompressionStream("zstd")),
    "application/zstd",
  );

const listingOf = (raw: Uint8Array) =>
  Listing.assert(new TextDecoder().decode(Bun.zstdDecompressSync(raw)));

// An import, or a version saved before packs: the whole app as one JSON bundle.
const wholeApp = (raw: Uint8Array) =>
  bundleFiles(Bundle.assert(new TextDecoder().decode(raw)));

/** The files `last` holds, or none when it was saved from another folder. */
async function filesBefore(
  last: ArtifactVersion | undefined,
  read: ReadBlob,
): Promise<Listed[]> {
  const blob = last?.app?.listing ?? last?.blob;
  const raw = blob && !last?.files && (await read(blob));
  if (!raw) return [];
  if (last?.app) return listingOf(raw);
  // Kept whole, so no pack holds its files.
  return Array.from(wholeApp(raw), ([path, data]) => ({
    path,
    sha256: digest(data),
    pack: 0,
    at: 0,
    size: data.length,
  }));
}

/** One version's files, or undefined when their bytes are gone. */
export async function unpackApp(
  versions: readonly ArtifactVersion[],
  version: ArtifactVersion,
  read: ReadBlob,
): Promise<AppFiles | undefined> {
  const blob = version.app?.listing ?? version.blob;
  const raw = blob && (await read(blob));
  if (!raw) return undefined;
  if (!version.app) return wholeApp(raw);
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const [pack, held] of Map.groupBy(listingOf(raw), (file) => file.pack)) {
    const from = versions.find((each) => each.version === pack)?.app?.pack;
    const packed = from && (await read(from));
    if (!packed) return undefined;
    const data = Bun.zstdDecompressSync(packed);
    // Copied, so files since replaced do not stay in memory with their pack.
    for (const { path, at, size } of held)
      files.set(path, new Uint8Array(data.subarray(at, at + size)));
  }
  return files;
}

/** What to file for these files after `last`: its own hash and nothing to store when they are the same. */
export async function packApp(
  files: AppFiles,
  last: ArtifactVersion | undefined,
  read: ReadBlob,
) {
  const previous = await filesBefore(last, read);
  const held = new Map(
    previous.flatMap((file) => (file.pack > 0 ? [[file.sha256, file]] : [])),
  );
  const pack = (last?.version ?? 0) + 1;
  const added: Uint8Array<ArrayBuffer>[] = [];
  const listing: Listed[] = [];
  let at = 0;
  let holdsText = false;
  for (const [path, data] of files) {
    holdsText ||= isUtf8(data);
    const sha256 = digest(data);
    let file = held.get(sha256);
    if (!file) {
      file = { path, sha256, pack, at, size: data.length };
      held.set(sha256, file);
      added.push(data);
      at += data.length;
    }
    listing.push({ ...file, path });
  }
  const before = new Map(previous.map((file) => [file.path, file.sha256]));
  if (
    last &&
    before.size === listing.length &&
    listing.every((file) => before.get(file.path) === file.sha256)
  )
    return { sha256: last.sha256 };
  // A project's export carries its app as a bundle, which needs a text file.
  if (!holdsText)
    throw new Error("invalid_app: files must be a bundle with a file");
  const json = new TextEncoder().encode(JSON.stringify(listing));
  return {
    sha256: new Bun.CryptoHasher("sha256").update(json).digest("hex"),
    app: {
      listing: compressed([json]),
      ...(added.length > 0 ? { pack: compressed(added) } : {}),
    },
  };
}

/** The files as an app document's content, for what still carries an app as text. */
export function appContent(files: AppFiles): string {
  // No prototype, so a file named __proto__ is kept as any other.
  const none = () => Object.create(null) as Record<string, string>;
  const bundle = { files: none(), binary: none() };
  for (const [path, data] of files) addBundleFile(bundle, path, data);
  return bundleContent(bundle).content;
}
