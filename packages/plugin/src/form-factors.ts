import { type } from "arktype";
import {
  FormFactorName as Name,
  FormFactorSize as Size,
  PartsRecord,
  type DesignPartRecord,
  type FormFactorSize,
} from "@corbits-builder/schemas/artifact";

// A form factor is the kind of screen a design is for. A plugin that drafts designs brings some,
// each a folder of its rules, sizes, platforms and starting files; a project can write its own. The
// project saves the ones it is designed for, and its design has screens for each, in a folder of its own.

/** The form factors the project is designed for, as a list of { is, platform? }. */
export const FORM_FACTOR = "design.form-factor";
/** The form factors written for this project, by name. */
export const WRITTEN_FORM_FACTORS = "design.written-form-factors";
/** What Builder wrote of each filed design version that holds form factors, by the version's hash. */
export const DESIGN_PARTS = "design.parts";

/** The form factor whose product is a web page. Any other names a product that is not one. */
export const WEB_APP = "web-app";

const Saved = type({ "+": "reject", is: Name, "platform?": Name })
  .array()
  .atLeastLength(1);

// A form factor as a project writes it: whole, or based on one a plugin brings, whose rules,
// platforms, sizes and starting files it takes, giving only what differs.
const WrittenFormFactor = type({
  "+": "reject",
  "basedOn?": Name,
  "label?": "0 < string <= 60",
  "rules?": "0 < string <= 4000",
  "sizes?": Size.array()
    .atLeastLength(1)
    .atMostLength(6)
    .narrow(
      (sizes, ctx) =>
        new Set(sizes.map(({ name }) => name)).size === sizes.length ||
        ctx.mustBe("sizes with a name each of their own"),
    ),
  "platforms?": type.Record(Name, "0 < string <= 2000"),
});

/** A kind of screen: its rules, its sizes, its platforms' rules and the files a part starts from. */
export type FormFactor = {
  label: string;
  rules: string;
  sizes: readonly FormFactorSize[];
  platforms: Readonly<Record<string, string>>;
  start: Readonly<Record<string, string>>;
};

/**
 * One part of a design: a form factor on one platform, in the folder parts/<key>/ of the design,
 * with the rules its designer reads and the files it starts from.
 */
export type FormFactorPart = {
  key: string;
  label: string;
  sizes: readonly FormFactorSize[];
  rules: Readonly<Record<string, string>>;
  start: Readonly<Record<string, string>>;
};

const titleOf = (markdown: string, otherwise: string) =>
  markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? otherwise;

const under = (prefix: string, files: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(files).flatMap(([path, text]) =>
      path.startsWith(prefix) ? [[path.slice(prefix.length), text]] : [],
    ),
  );

/**
 * The form factors a plugin brings, from the files of its form factors folder by path: each is a
 * folder named for it, with FORM-FACTOR.md, sizes.json, platforms/<name>.md and start/.
 */
export function formFactorsIn(
  files: Readonly<Record<string, string>>,
): Record<string, FormFactor> {
  // The one most projects are for is named first.
  const names = Object.keys(files)
    .flatMap((path) => /^([^/]+)\/FORM-FACTOR\.md$/.exec(path)?.[1] ?? [])
    .sort((a, b) => Number(b === WEB_APP) - Number(a === WEB_APP));
  return Object.fromEntries(
    names.map((name) => {
      const own = under(`${name}/`, files);
      const rules = own["FORM-FACTOR.md"] ?? "";
      return [
        name,
        {
          label: titleOf(rules, name),
          rules,
          sizes: Size.array()
            .atLeastLength(1)
            .assert(JSON.parse(own["sizes.json"] ?? "[]")),
          platforms: Object.fromEntries(
            Object.entries(under("platforms/", own)).map(([path, text]) => [
              path.replace(/\.md$/, ""),
              text,
            ]),
          ),
          start: under("start/", own),
        },
      ];
    }),
  );
}

/** Sizes as an agent reads them: each by name and pixels, the first one first. */
export const sizesText = (sizes: readonly FormFactorSize[]) =>
  sizes
    .map(
      ({ name, width, height }) => `${name} ${String(width)}x${String(height)}`,
    )
    .join(", ");

/** A form factor as an agent reads it: its name with its platform, its key and its sizes. */
export const formFactorText = ({
  key,
  label,
  sizes,
}: Pick<FormFactorPart, "key" | "label" | "sizes">) =>
  `${label} (${key}), ${sizesText(sizes)}`;

/** The same, with its folder in the design. */
export const partText = (part: FormFactorPart) =>
  `${formFactorText(part)}, in parts/${part.key}/`;

/** Each form factor by name, with its platforms and sizes, as a refusal lists them. */
export const formFactorsText = (known: Readonly<Record<string, FormFactor>>) =>
  Object.entries(known)
    .map(([name, { platforms, sizes }]) => {
      const on = Object.keys(platforms);
      return `${name}${on.length === 0 ? "" : ` on ${on.join(" or ")}`} (${sizesText(sizes)})`;
    })
    .join("; ");

/** The form factors a project wrote, or why what it saved is not usable. */
export function writtenFormFactors(
  value: unknown,
  builtIn: Readonly<Record<string, FormFactor>>,
): Readonly<Record<string, FormFactor>> | string {
  if (value === null || value === undefined) return {};
  const read = type.Record(Name, WrittenFormFactor)(value);
  if (read instanceof type.errors) return `Fix this: ${read.summary}.`;
  const written: Record<string, FormFactor> = {};
  for (const [name, own] of Object.entries(read)) {
    const { label, rules, sizes, platforms = {} } = own;
    if (own.basedOn === undefined) {
      if (label === undefined || rules === undefined || sizes === undefined) {
        const lacking = Object.entries({ label, rules, sizes }).flatMap(
          ([field, given]) => (given === undefined ? [field] : []),
        );
        return `${name} has no ${lacking.join(", no ")}. Add what it lacks, or a basedOn that names the one of Builder's form factors to take it from.`;
      }
      written[name] = { label, rules, sizes, platforms, start: {} };
      continue;
    }
    const base = builtIn[own.basedOn];
    if (base === undefined)
      return `${name} is based on ${own.basedOn}, which is not one of Builder's form factors. They are ${formFactorsText(builtIn)}.`;
    written[name] = {
      label: label ?? base.label,
      // Its own rules come after the ones it is based on, and win where they differ.
      rules:
        rules === undefined
          ? base.rules
          : `${base.rules.trimEnd()}\n\n## ${label ?? name}, where it differs\n\n${rules}`,
      sizes: sizes ?? base.sizes,
      platforms: { ...base.platforms, ...platforms },
      start: base.start,
    };
  }
  // Each name, and each name with one of its platforms, is a folder of a design, so no two are one.
  const taken = new Set<string>();
  for (const [name, { platforms }] of [
    ...Object.entries(builtIn),
    ...Object.entries(written),
  ])
    for (const key of [
      name,
      ...Object.keys(platforms).map((platform) => `${name}-${platform}`),
    ]) {
      if (taken.has(key))
        return `${key} already names one of the form factors, or one on a platform. Give the one you write another name.`;
      taken.add(key);
    }
  return written;
}

/**
 * The parts the project's saved form factors make: one for each form factor, or one for each of its
 * platforms, all of them when the saved entry names none. Or why the saved values are not usable,
 * with what to save instead.
 */
export function formFactorParts(
  values: Readonly<Record<string, unknown>>,
  builtIn: Readonly<Record<string, FormFactor>>,
): readonly FormFactorPart[] | string {
  const own = writtenFormFactors(values[WRITTEN_FORM_FACTORS], builtIn);
  if (typeof own === "string") return own;
  const known = { ...builtIn, ...own };
  const saved = Saved(values[FORM_FACTOR]);
  if (saved instanceof type.errors)
    return `The form factors are not a usable list: ${saved.summary}. The form factors are ${formFactorsText(known)}.`;
  const parts = new Map<string, FormFactorPart>();
  for (const { is, platform } of saved) {
    const factor = known[is];
    if (factor === undefined)
      return `${is} is not a form factor. The form factors are ${formFactorsText(known)}.`;
    const platforms = Object.keys(factor.platforms);
    if (platform !== undefined && !platforms.includes(platform))
      return platforms.length === 0
        ? `${is} has no platforms, so leave platform out: { "is": "${is}" }.`
        : `${platform} is not a platform of ${is}. Its platforms are ${platforms.join(", ")}; leave platform out for all of them.`;
    const each = platform !== undefined ? [platform] : platforms;
    for (const name of each.length === 0 ? [undefined] : each) {
      const key = name === undefined ? is : `${is}-${name}`;
      const platformRules = name === undefined ? "" : factor.platforms[name];
      parts.set(key, {
        key,
        label:
          name === undefined
            ? factor.label
            : `${factor.label}, ${titleOf(platformRules ?? "", name)}`,
        sizes: factor.sizes,
        rules: {
          "FORM-FACTOR.md": factor.rules,
          "sizes.json": `${JSON.stringify(factor.sizes, null, 2)}\n`,
          ...(platformRules ? { "PLATFORM.md": platformRules } : {}),
        },
        start: factor.start,
      });
    }
  }
  return [...parts.values()];
}

const Records = type({ "[string]": PartsRecord });

/** The saved records of the design versions that were filed for form factors. */
export function designRecords(
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, PartsRecord>> {
  const read = Records(values[DESIGN_PARTS] ?? {});
  return read instanceof type.errors ? {} : read;
}

/** The form factors the version with this hash holds on record; undefined for any other design. */
export function recordedParts(
  values: Readonly<Record<string, unknown>>,
  sha256: string,
): DesignPartRecord[] | undefined {
  const parts = designRecords(values)[sha256]?.parts;
  return parts?.length ? parts : undefined;
}

/**
 * The form factors a design holds a folder for, or why the saved ones are unusable. None when the
 * project saved none, or only the web app, whose design is one web page as it always was.
 */
export function savedFormFactors(
  values: Readonly<Record<string, unknown>>,
  builtIn: Readonly<Record<string, FormFactor>>,
): readonly FormFactorPart[] | string {
  if ((values[FORM_FACTOR] ?? null) === null) return [];
  const parts = formFactorParts(values, builtIn);
  if (typeof parts === "string") return parts;
  return parts.every(({ key }) => key === WEB_APP) ? [] : parts;
}

/** A form factor a design has screens for, and the folder of the design that holds them. */
type Designed = Pick<FormFactorPart, "key" | "label" | "sizes"> & {
  folder: string;
};

/**
 * The form factors the project is for, set against one version of its design: held are those the
 * version has screens for, at the sizes it was made for, and lacking the others. One the project is
 * no longer for is in neither.
 */
export type DesignedFormFactors = {
  held: readonly Designed[];
  lacking: readonly FormFactorPart[];
};

/** Undefined when the project saved no form factor, or none that is usable. */
export function designedFormFactors(
  values: Readonly<Record<string, unknown>>,
  builtIn: Readonly<Record<string, FormFactor>>,
  design: { sha256: string } | undefined,
): DesignedFormFactors | undefined {
  const parts = formFactorParts(values, builtIn);
  if (typeof parts === "string") return undefined;
  // A design with no form factor on record, such as every design made before Builder had them, is
  // one web page at the design's root.
  const recorded: readonly Designed[] =
    design === undefined
      ? []
      : (recordedParts(values, design.sha256)?.map((part) => ({
          ...part,
          folder: `parts/${part.key}/`,
        })) ??
        parts
          .filter(({ key }) => key === WEB_APP)
          .map((part) => ({ ...part, folder: "" })));
  const among = (list: readonly { key: string }[], key: string) =>
    list.some((each) => each.key === key);
  return {
    held: recorded.filter(({ key }) => among(parts, key)),
    lacking: parts.filter(({ key }) => !among(recorded, key)),
  };
}
