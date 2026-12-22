import { type } from "arktype";
import {
  FormFactorFrame as Frame,
  FormFactorName as Name,
  FormFactorSize as Size,
  type DesignFormFactor,
  type FormFactorFrame,
  type FormFactorSize,
} from "@corbits-builder/schemas/artifact";

// A form factor is the kind of screen a design is for. A plugin that drafts designs brings some,
// each a folder of its rules, sizes, platforms and starting files; a project can write its own. The
// project saves the ones it is designed for, and its design has screens for each, in a folder of its own.

// No manifest declares these two values: discover would then list them for every project, and only
// the designer's start writes them.
/** The form factors the project is designed for: { is, platform } for each platform of one that has any, or { is }. */
export const FORM_FACTOR = "design.form-factor";
/** The form factors written for this project, by name. */
export const WRITTEN_FORM_FACTORS = "design.written-form-factors";

/** The form factor whose screens, when it is a design's only one, are one web page at its root. */
export const WEB_APP = "web-app";

export const SavedFormFactors = type({
  "+": "reject",
  is: Name,
  "platform?": Name,
})
  .array()
  .atLeastLength(1);
export type FormFactorEntry = { is: string; platform?: string | undefined };

/** The key of a saved form factor, which names its folder in the design. */
export const formFactorKey = ({ is, platform }: FormFactorEntry) =>
  platform === undefined ? is : `${is}-${platform}`;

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
  // The limit is here, on what an agent writes: a record's own schema bounds no length.
  "frame?": Frame.and({ html: "string <= 12000" }),
});

/** A kind of screen: its rules, its sizes, its platforms' rules and the files its screens start from. */
export type FormFactor = {
  label: string;
  rules: string;
  sizes: FormFactorSize[];
  platforms: Readonly<Record<string, string>>;
  start: Readonly<Record<string, string>>;
  basedOn?: string;
  frame?: FormFactorFrame;
};

/**
 * One of the project's form factors, on one platform when it has any: the rules its designer reads and
 * the files its screens start from. Its folder in the design is form-factors/<key>/.
 */
export type ProjectFormFactor = DesignFormFactor & {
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
export const formFactorText = ({ key, label, sizes }: DesignFormFactor) =>
  `${label} (${key}), ${sizesText(sizes)}`;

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
      const { frame } = own;
      const [screen] = sizes;
      // The preview puts the screen in its frame at the first size, so the frame has room for all of it.
      if (
        frame !== undefined &&
        screen !== undefined &&
        (frame.left + screen.width > frame.width ||
          frame.top + screen.height > frame.height)
      )
        return `${name}'s frame is ${String(frame.width)}x${String(frame.height)}, and its screen, ${String(screen.width)}x${String(screen.height)} at left ${String(frame.left)} and top ${String(frame.top)}, reaches outside it. Make the frame larger or move the screen.`;
      written[name] = {
        label,
        rules,
        sizes,
        platforms,
        start: {},
        ...(frame === undefined ? {} : { frame }),
      };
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
      basedOn: own.basedOn,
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
 * The project's form factors, one for each saved entry and none when it saved none. Or why the saved
 * values are not usable, with what to save instead.
 */
export function projectFormFactors(
  values: Readonly<Record<string, unknown>>,
  builtIn: Readonly<Record<string, FormFactor>>,
): readonly ProjectFormFactor[] | string {
  if ((values[FORM_FACTOR] ?? null) === null) return [];
  const own = writtenFormFactors(values[WRITTEN_FORM_FACTORS], builtIn);
  if (typeof own === "string") return own;
  const known = { ...builtIn, ...own };
  const saved = SavedFormFactors(values[FORM_FACTOR]);
  if (saved instanceof type.errors)
    return `The form factors are not a usable list: ${saved.summary}. The form factors are ${formFactorsText(known)}.`;
  const formFactors: ProjectFormFactor[] = [];
  for (const { is, platform } of saved) {
    const factor = known[is];
    if (factor === undefined)
      return `${is} is not a form factor. The form factors are ${formFactorsText(known)}.`;
    const platforms = Object.keys(factor.platforms);
    if (
      platform === undefined
        ? platforms.length > 0
        : !platforms.includes(platform)
    )
      return `The project cannot be for ${is} ${platform === undefined ? "without a platform" : `on ${platform}`}: ${is} has ${platforms.length === 0 ? "no platforms, so give it without a platform" : `the platforms ${platforms.join(", ")}. Correct it`}, or when the project already has it, drop it: ${JSON.stringify({ is, platform, drop: true })}.`;
    const platformRules = factor.platforms[platform ?? ""];
    formFactors.push({
      key: formFactorKey({ is, platform }),
      label:
        platform === undefined
          ? factor.label
          : `${factor.label}, ${titleOf(platformRules ?? "", platform)}`,
      sizes: factor.sizes,
      ...(factor.basedOn === undefined ? {} : { basedOn: factor.basedOn }),
      ...(factor.frame === undefined ? {} : { frame: factor.frame }),
      rules: {
        "FORM-FACTOR.md": factor.rules,
        "sizes.json": `${JSON.stringify(factor.sizes, null, 2)}\n`,
        ...(platformRules ? { "PLATFORM.md": platformRules } : {}),
      },
      start: factor.start,
    });
  }
  return formFactors;
}

/**
 * Whether the design is one web page at its root, with no folder for a form factor: the project saved
 * none, or the web app alone, which is one form factor like any other everywhere else.
 */
export const isOneWebPage = (formFactors: readonly ProjectFormFactor[]) =>
  formFactors.every(({ key }) => key === WEB_APP);

/**
 * The form factors the project is for, set against one version of its design: held are those the
 * version has screens for, at the sizes it was made for and in that folder of it, and lacking the
 * others. One the project is no longer for is in neither.
 */
export type HeldAndLacking = {
  held: readonly (DesignFormFactor & { folder: string })[];
  lacking: readonly ProjectFormFactor[];
};

/** Undefined when the project saved no form factor, or none that is usable. */
export function heldAndLacking(
  values: Readonly<Record<string, unknown>>,
  builtIn: Readonly<Record<string, FormFactor>>,
  design: { formFactors?: readonly DesignFormFactor[] } | undefined,
): HeldAndLacking | undefined {
  const formFactors = projectFormFactors(values, builtIn);
  if (typeof formFactors === "string" || formFactors.length === 0)
    return undefined;
  // A version that names no form factors, such as every one filed before Builder had them, is one web
  // page at the design's root.
  const designed: HeldAndLacking["held"] =
    design === undefined
      ? []
      : (design.formFactors?.map((factor) => ({
          ...factor,
          folder: `form-factors/${factor.key}/`,
        })) ??
        formFactors
          .filter(({ key }) => key === WEB_APP)
          .map((factor) => ({ ...factor, folder: "" })));
  const among = (list: readonly { key: string }[], key: string) =>
    list.some((each) => each.key === key);
  return {
    held: designed.filter(({ key }) => among(formFactors, key)),
    lacking: formFactors.filter(({ key }) => !among(designed, key)),
  };
}
