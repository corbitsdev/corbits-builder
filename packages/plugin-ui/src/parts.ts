import type {
  DesignPartRecord,
  FilesAddress,
} from "@corbits-builder/schemas/artifact";

// A design made for form factors holds a folder for each, parts/<key>/, with its page, and names
// its pictures for them, .shots/<key>__<screen>.png, taken at the form factor's first size. A
// person reads the form factor's name, never the key.

export type PartSize = DesignPartRecord["sizes"][number];

/** The form factors a design holds. One that holds none, a web app's included, is a plain web page. */
export const partsIn = (
  files: FilesAddress | undefined,
): readonly DesignPartRecord[] | undefined =>
  files?.parts?.length ? files.parts : undefined;

/** A name from a path or a size, such as sign-in_page, as words. */
export const spoken = (name: string) => {
  const words = name.replaceAll(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const sizeText = ({ name, width, height }: PartSize) =>
  `${spoken(name)}, ${String(width)} by ${String(height)}`;

/** The form factor a picture belongs to, and the picture's route in that form factor's page. */
export function partOfShot(
  parts: readonly DesignPartRecord[] | undefined,
  shot: string,
): { part: DesignPartRecord; route: string } | undefined {
  const path = shot.replace(/^\.shots\//, "").replace(/\.png$/, "");
  const part = parts?.find(({ key }) => path.startsWith(`${key}__`));
  return part && { part, route: path.slice(part.key.length + 2) };
}

/** Where a comment on a form factor's picture stands, for the agent that reads it; nothing in a design without any. */
export function commentPlace(
  part: DesignPartRecord | undefined,
  size = part?.sizes[0],
): string {
  return part === undefined || size === undefined
    ? ""
    : ` on ${part.label} (${String(size.width)}x${String(size.height)}, parts/${part.key}/)`;
}

/** Matches what commentPlace writes, or nothing. */
export const COMMENT_PLACE = String.raw`(?: on .+? \(\d+x\d+, parts\/\S+\/\))?`;
