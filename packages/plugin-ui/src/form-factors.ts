import type {
  DesignFormFactor,
  FormFactorSize,
} from "@corbits-builder/schemas/artifact";

// A design made for form factors holds a folder for each, form-factors/<key>/, with its page, and names
// its pictures for them, .shots/<key>__<screen>.png, taken at the form factor's first size. A
// person reads the form factor's name, never the key.

/** A name from a path or a size, such as sign-in_page, as words. */
export const spoken = (name: string) => {
  const words = name.replaceAll(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const measurementsText = ({ width, height }: FormFactorSize) =>
  `${String(width)} by ${String(height)}`;

export const sizeText = (size: FormFactorSize) =>
  `${spoken(size.name)}, ${measurementsText(size)}`;

/** The form factor a picture belongs to, and the picture's route in that form factor's page. */
export function factorOfShot(
  formFactors: readonly DesignFormFactor[] | undefined,
  shot: string,
): { factor: DesignFormFactor; route: string } | undefined {
  const path = shot.replace(/^\.shots\//, "").replace(/\.png$/, "");
  const factor = formFactors?.find(({ key }) => path.startsWith(`${key}__`));
  return factor && { factor, route: path.slice(factor.key.length + 2) };
}

/** Where a comment on a form factor's picture stands, for the agent that reads it; nothing in a design without any. */
export function commentPlace(
  factor: DesignFormFactor | undefined,
  size = factor?.sizes[0],
): string {
  return factor === undefined || size === undefined
    ? ""
    : ` on ${factor.label} (${String(size.width)}x${String(size.height)}, form-factors/${factor.key}/)`;
}

/** Matches what commentPlace writes, giving the form factor's label and key, or nothing. */
export const COMMENT_PLACE = String.raw`(?: on (.+?) \(\d+x\d+, form-factors\/(\S+)\/\))?`;
