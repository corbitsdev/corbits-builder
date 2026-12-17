import type { FilesAddress } from "@corbits-builder/schemas/artifact";

/** A filed folder's one file, shown by itself instead of in the folder's list. */
export type LoneFile = {
  readonly name: string;
  readonly url: string;
  readonly picture: boolean;
};

const PICTURE = /\.(?:png|jpe?g|webp|gif|avif|svg)$/i;
const ZIP = /\.zip$/i;

/**
 * A folder's lone file, when it shows better alone: a picture inline, and a zip, which the browser
 * saves rather than opens. Any other file stays in the folder's list, where it opens inside the
 * frame; opened from Builder's own page it would replace it.
 */
export function loneFileOf(
  folder: FilesAddress | undefined,
): LoneFile | undefined {
  if (folder?.lone === undefined) return undefined;
  const name = folder.lone;
  const picture = PICTURE.test(name);
  if (!picture && !ZIP.test(name)) return undefined;
  return { name, url: folder.url + encodeURIComponent(name), picture };
}
