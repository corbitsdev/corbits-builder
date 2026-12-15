import {
  strToU8,
  Unzip,
  UnzipInflate,
  UnzipPassThrough,
  unzipSync,
  zipSync,
  type Zippable,
} from "fflate";

export class ZipError extends Error {
  override name = "ZipError";
}

export type ZipEntry = { path: string; data: Uint8Array<ArrayBuffer> | string };
export type UnzippedEntry = { path: string; data: Uint8Array<ArrayBuffer> };
export type UnzipOptions = { maxTotalBytes?: number; plainOnly?: boolean };

const DEFAULT_MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const DRIVE_PREFIX = /^[A-Za-z]:/;
const FILE_TYPE = 0o170000;
const REGULAR_FILE = 0o100000;
const DIRECTORY = 0o040000;
const EPOCH = new Date(1980, 0, 1);

function normalizePath(path: string): string {
  if (
    path.length === 0 ||
    path.includes("\0") ||
    path.includes("\\") ||
    path.startsWith("/") ||
    DRIVE_PREFIX.test(path)
  ) {
    throw new ZipError(`unsafe entry name "${path}"`);
  }
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  if (trimmed.length === 0) throw new ZipError(`unsafe entry name "${path}"`);
  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new ZipError(`unsafe entry name "${path}"`);
    }
  }
  return segments.join("/");
}

function checkName(path: string, seen: Set<string>): string {
  const normalized = normalizePath(path);
  if (seen.has(normalized))
    throw new ZipError(`duplicate entry name "${path}"`);
  seen.add(normalized);
  return normalized;
}

function asZipError(cause: unknown): ZipError {
  if (cause instanceof ZipError) return cause;
  return new ZipError(cause instanceof Error ? cause.message : String(cause), {
    cause,
  });
}

export async function zip(
  entries: readonly ZipEntry[],
): Promise<Uint8Array<ArrayBuffer>> {
  const seen = new Set<string>();
  const files: Zippable = Object.create(null) as Zippable;
  for (const { path, data } of entries) {
    checkName(path, seen);
    files[path] = typeof data === "string" ? strToU8(data) : data;
  }
  try {
    return zipSync(files, { mtime: EPOCH });
  } catch (cause) {
    throw asZipError(cause);
  }
}

export async function unzip(
  bytes: Uint8Array<ArrayBuffer>,
  {
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    plainOnly = false,
  }: UnzipOptions = {},
): Promise<UnzippedEntry[]> {
  if (Number.isNaN(maxTotalBytes) || maxTotalBytes < 0) {
    throw new ZipError(`invalid maxTotalBytes limit: ${String(maxTotalBytes)}`);
  }
  const expected = new Set<string>();
  let declaredTotal = 0;
  try {
    // Pass 1: validate central directory metadata, path safety, attributes, and declared sizes
    // without allocating any decompression buffers.
    unzipSync(bytes, {
      filter(file) {
        checkName(file.name, expected);
        if (plainOnly) {
          const kind = (file.attrs >>> 16) & FILE_TYPE;
          if (kind !== 0 && kind !== REGULAR_FILE && kind !== DIRECTORY)
            throw new ZipError(`${file.name} is not a plain file or folder`);
        }
        if (file.originalSize < 0)
          throw new ZipError(`invalid entry size for "${file.name}"`);
        declaredTotal += file.originalSize;
        if (declaredTotal > maxTotalBytes)
          throw new ZipError(
            `archive expands to ${String(declaredTotal)} bytes, over the ${String(maxTotalBytes)} limit`,
          );
        return false;
      },
    });

    // Pass 2: stream-extract and enforce actual cumulative byte limit before accumulating buffers.
    const extracted = new Set<string>();
    const entries: UnzippedEntry[] = [];
    let actualTotal = 0;
    const unzipper = new Unzip((file) => {
      const normalized = checkName(file.name, extracted);
      if (!expected.has(normalized)) {
        throw new ZipError(`unexpected entry name "${file.name}"`);
      }
      const chunks: Uint8Array[] = [];
      let entryLength = 0;
      file.ondata = (err, chunk, final) => {
        if (err) throw asZipError(err);
        actualTotal += chunk.length;
        if (actualTotal > maxTotalBytes) {
          throw new ZipError(
            `archive expands to ${String(actualTotal)} bytes, over the ${String(maxTotalBytes)} limit`,
          );
        }
        if (chunk.length > 0) {
          chunks.push(chunk);
          entryLength += chunk.length;
        }
        if (final) {
          const data = new Uint8Array(entryLength);
          let offset = 0;
          for (const part of chunks) {
            data.set(part, offset);
            offset += part.length;
          }
          entries.push({ path: file.name, data });
        }
      };
      file.start();
    });
    unzipper.register(UnzipPassThrough);
    unzipper.register(UnzipInflate);
    unzipper.push(bytes, true);

    if (entries.length !== expected.size) {
      throw new ZipError(
        `archive entry count mismatch: extracted ${String(entries.length)}, expected ${String(expected.size)}`,
      );
    }
    return entries;
  } catch (cause) {
    throw asZipError(cause);
  }
}
