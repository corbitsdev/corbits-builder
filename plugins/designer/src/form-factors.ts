import { DesignSize } from "@corbits-builder/schemas/artifact";
import {
  FORM_FACTOR,
  FormFactorChoices,
  formFactorKey,
  type FormFactorChoice,
} from "@corbits-builder/schemas/form-factor";
import { type } from "arktype";
import { formFactorFiles } from "./skills.ts" with { type: "macro" };

/** The project value that holds the form factors written for this project, each its files by name. */
export const OWN_FORM_FACTORS = "design.form-factors";

/**
 * What mockup does in a project with no form factor saved. "as main" makes a web design just as it
 * did before form factors, and says nothing of them. "ask" refuses until one is saved, and the
 * refusal lists them and gives the command that saves one.
 */
export type NoFormFactor = "as main" | "ask";
export const NO_FORM_FACTOR: NoFormFactor = "as main";

/** The command that saves a project's form factors, as the coordinator's shell runs it. */
const saveCommand = (choices: readonly FormFactorChoice[]) =>
  `echo '${JSON.stringify({ [FORM_FACTOR]: choices })}' > values.json && builder files save --values values.json`;

const BUILT_IN = formFactorFiles();
const RULES = "FORM-FACTOR.md";
const BASED_ON = "based-on";
const START = "start/";
const PLATFORMS = "platforms/";

const Sizes = type("string.json.parse").to(
  DesignSize.onUndeclaredKey("reject").array().atLeastLength(1),
);

// The names are folders in the designer's workspace, so they are plain slugs. One based on a built-in
// form factor may leave its sizes to that one.
const Own = type({
  "+": "reject",
  "[/^[a-z0-9]+(-[a-z0-9]+)*$/]": type({
    "+": "reject",
    "FORM-FACTOR.md": "string > 0",
    "based-on?": "string > 0",
    "sizes.json?": type("string").narrow((text, ctx) => {
      const sizes = Sizes(text);
      return sizes instanceof type.errors
        ? ctx.reject({ expected: `a list of sizes (${sizes.summary})` })
        : true;
    }),
    "[/^platforms\\/[a-z0-9]+(-[a-z0-9]+)*\\.md$/]": "string > 0",
  }).narrow((files, ctx) =>
    files["sizes.json"] === undefined && files["based-on"] === undefined
      ? ctx.reject({ expected: "given its sizes.json", actual: "" })
      : true,
  ),
});

type Files = Readonly<Record<string, string>>;
type FormFactors = Readonly<Record<string, Files>>;

/** A form factor the project is for, with its files and the platform it runs on when the project names one. */
export type FormFactor = FormFactorChoice & { files: Files };

/** The files under a folder of a form factor, by their path inside it. */
const under = (files: Files, folder: string) =>
  Object.fromEntries(
    Object.entries(files)
      .filter(([path]) => path.startsWith(folder))
      .map(([path, text]) => [path.slice(folder.length), text]),
  );

const platformsOf = (files: Files) =>
  Object.keys(under(files, PLATFORMS)).map((file) => file.replace(/\.md$/, ""));

const sizesOf = (files: Files) => Sizes.assert(files["sizes.json"]);
const sizeNames = (files: Files) => sizesOf(files).map(({ name }) => name);

const listed = (all: FormFactors) =>
  Object.entries(all)
    .map(([name, files]) => {
      const platforms = platformsOf(files);
      if (platforms.length > 0)
        return `${name} (platforms: ${platforms.join(", ")})`;
      const sizes = sizeNames(files);
      return sizes.length > 1 ? `${name} (sizes: ${sizes.join(", ")})` : name;
    })
    .join(", ");

/** A form factor's files with this size first, the one a design is made and pictured at. */
const sizedFirst = (files: Files, first: string): Files => ({
  ...files,
  "sizes.json": `${JSON.stringify(
    sizesOf(files).toSorted(
      (a, b) => Number(b.name === first) - Number(a.name === first),
    ),
    null,
    2,
  )}\n`,
});

/** A based-on form factor's rules or one platform's: its own first, then the built-in one's. */
const rulesOver = (own: string, base: string, name: string) =>
  `${own.trimEnd()}\n\n# Also from ${name}\n\nThese rules hold too, except where one above says otherwise.\n\n${base.replace(/^#/gm, "##")}`;

/**
 * A form factor with everything of the built-in one it is based on that it does not replace: its
 * sizes, platforms and starting files as they are, and its rules after its own.
 */
function withBase(files: Files): Files | undefined {
  const { [BASED_ON]: name, ...own } = files;
  if (name === undefined) return files;
  const base = Object.hasOwn(BUILT_IN, name) ? BUILT_IN[name] : undefined;
  if (base === undefined) return undefined;
  const merged: Record<string, string> = { ...base, ...own };
  for (const [path, text] of Object.entries(own)) {
    const under = base[path];
    if (under !== undefined && (path === RULES || path.startsWith(PLATFORMS)))
      merged[path] = rulesOver(text, under, name);
  }
  return merged;
}

/** The form factors written for this project, or why the saved ones cannot be used. */
function ownFormFactors(value: unknown): FormFactors | string {
  if (value === null || value === undefined) return {};
  const own = Own(value);
  if (own instanceof type.errors)
    return `the saved ${OWN_FORM_FACTORS} is unreadable (${own.summary})`;
  const taken = Object.keys(own).find((name) => Object.hasOwn(BUILT_IN, name));
  if (taken !== undefined)
    return `the saved ${OWN_FORM_FACTORS} has a ${taken}, the name of a built-in one`;
  const resolved: Record<string, Files> = {};
  for (const [name, files] of Object.entries(own)) {
    const whole = withBase(files);
    if (whole === undefined)
      return `the saved ${OWN_FORM_FACTORS} has a ${name} whose ${BASED_ON} is not the name of a built-in one: use ${Object.keys(BUILT_IN).join(", ")}`;
    resolved[name] = whole;
  }
  return resolved;
}

const Tried = type({
  "+": "ignore",
  is: "string",
  "platform?": "string | string[]",
  "platforms?": "string[]",
  "size?": "string",
});
const TriedList = Tried.or(Tried.array());
type Tried = typeof Tried.infer;

const askedOf = ({ platform = [], platforms = [] }: Tried) =>
  [platform, platforms].flat();

/**
 * What an entry that cannot be used was meant to be, when that is clear: one entry for each
 * platform, none for a form factor that has none, where a size named as the platform is the size.
 */
function meant(entry: Tried, files: Files): FormFactorChoice[] | undefined {
  const { is } = entry;
  const asked = askedOf(entry);
  const sizes = sizeNames(files);
  const known = platformsOf(files);
  const size = entry.size ?? sizes.find((name) => asked.includes(name));
  if (size !== undefined && !sizes.includes(size)) return undefined;
  const sized = size === undefined ? {} : { size };
  if (known.length === 0)
    return asked.length > 0 && size === undefined && sizes.length > 1
      ? undefined
      : [{ is, ...sized }];
  if (asked.some((each) => !known.includes(each))) return undefined;
  return asked.length === 0
    ? [{ is, ...sized }]
    : asked.map((platform) => ({ is, platform, ...sized }));
}

const entriesText = (choices: readonly FormFactorChoice[]) =>
  choices.map((choice) => JSON.stringify(choice)).join(", ");

/** What is wrong with the platform or size an entry names, and what is allowed. */
function entryProblem(entry: Tried, files: Files): string | undefined {
  const { is, platform, platforms, size } = entry;
  const asked = askedOf(entry);
  const known = platformsOf(files);
  const sizes = sizeNames(files);
  if (platforms !== undefined || asked.length > 0) {
    if (known.length === 0) {
      const other =
        sizes.slice(1).find((name) => asked.includes(name)) ?? sizes[1];
      return other === undefined
        ? `${is} takes no platform: save ${entriesText([{ is }])}`
        : `${is} takes no platform. Its sizes are ${sizes.join(", ")}. For a ${other}-first ${is.replaceAll("-", " ")} save ${entriesText([{ is, size: other }])}`;
    }
    const unknown = asked.find((each) => !known.includes(each));
    if (unknown !== undefined)
      return `${is} has no platform ${unknown}: use ${known.toReversed().join(" or ")}`;
    if (platforms !== undefined || Array.isArray(platform))
      return `one platform per entry; for two platforms save two entries: ${entriesText(meant(entry, files) ?? [])}`;
  }
  return size === undefined || sizes.includes(size)
    ? undefined
    : `${is} has no size ${size}: use ${sizes.join(" or ")}`;
}

/** The first thing wrong with the platforms and sizes a value names, with the value it was meant to be when that is clear. */
function choiceProblem(value: unknown, all: FormFactors) {
  const tried = TriedList(value);
  if (tried instanceof type.errors) return undefined;
  const entries = [tried].flat().map((entry) => ({
    entry,
    files: Object.hasOwn(all, entry.is) ? all[entry.is] : undefined,
  }));
  const why = entries
    .map(({ entry, files }) => files && entryProblem(entry, files))
    .find((problem) => problem !== undefined);
  if (why === undefined) return undefined;
  const corrected = entries.map(
    ({ entry, files }) => files && meant(entry, files),
  );
  return {
    why,
    corrected: corrected.every((each) => each !== undefined)
      ? corrected.flat()
      : undefined,
  };
}

/**
 * The form factors a project's values name, from the built-in ones and those written for the
 * project, or why they name none a design can start from.
 */
export function readFormFactors(
  values: Readonly<Record<string, unknown>>,
): { formFactors: readonly FormFactor[] } | { problem: string } {
  const own = ownFormFactors(values[OWN_FORM_FACTORS]);
  const all: FormFactors =
    typeof own === "string" ? BUILT_IN : { ...BUILT_IN, ...own };
  const refused = (why: string) => ({
    problem: `The project's form factor is not settled: ${why}. The form factors are: ${listed(all)}. Choose from what the person said, or ask them when it is not clear. When none fits, write a new one first: builder skills get create-form-factor says how. List each kind of screen, with its platform when the person named one (an iPhone app is ios), and save it with this command, changed to fit:
${saveCommand([{ is: "phone-app", platform: "ios" }])}`,
  });
  if (typeof own === "string") return refused(own);
  const value = values[FORM_FACTOR];
  const wrong = choiceProblem(value, all);
  if (wrong !== undefined)
    return wrong.corrected === undefined
      ? refused(wrong.why)
      : {
          problem: `The project's form factor is not settled: ${wrong.why}. Save it with this command:
${saveCommand(wrong.corrected)}`,
        };
  if (value === null || value === undefined)
    return refused(`no ${FORM_FACTOR} is saved`);
  const choices = FormFactorChoices(value);
  if (choices instanceof type.errors)
    return refused(
      `the saved ${FORM_FACTOR} is unreadable (${choices.summary})`,
    );
  const formFactors = new Map<string, FormFactor>();
  for (const choice of choices) {
    const { is, platform } = choice;
    const files = Object.hasOwn(all, is) ? all[is] : undefined;
    if (files === undefined) return refused(`there is no form factor ${is}`);
    // A call could never say which of the two it means.
    if (
      platform === undefined &&
      choices.some((other) => other.is === is && other.platform !== undefined)
    )
      return refused(`one ${is} entry has a platform and another has none`);
    const key = formFactorKey(choice);
    if (formFactors.has(key) && formFactors.get(key)?.size !== choice.size)
      return refused(
        `${is} is listed twice with different sizes. One design serves every size: list it once, with the size to design first`,
      );
    formFactors.set(key, {
      ...choice,
      files: choice.size === undefined ? files : sizedFirst(files, choice.size),
    });
  }
  return { formFactors: [...formFactors.values()] };
}

/** What a design starts from in a project that saved no form factor: the web app's files. */
export const webStartFiles = (): Files =>
  under(BUILT_IN["web-app"] ?? {}, START);

/** What a first pass copies into out/, for a form factor that has starting files. */
export function startFiles({ files }: FormFactor): Files | undefined {
  const start = under(files, START);
  return Object.keys(start).length > 0 ? start : undefined;
}

/** The form-factor.json Builder files with a design: what it is for, and its sizes. */
export const formFactorFile = ({ is, platform, files }: FormFactor) =>
  `${JSON.stringify(
    [
      {
        is,
        ...(platform === undefined ? {} : { platform }),
        sizes: sizesOf(files),
      },
    ],
    null,
    2,
  )}\n`;

/** A form factor's rules and sizes, with its chosen platform's rules, by name/path. */
export const formFactorInputs = ({ is, platform, files }: FormFactor) =>
  Object.fromEntries(
    Object.entries(files)
      .filter(([path]) =>
        path.startsWith(PLATFORMS)
          ? path === `${PLATFORMS}${platform}.md`
          : !path.startsWith(START),
      )
      .map(([path, text]) => [`${is}/${path}`, text]),
  );

/**
 * Why values about to be saved would leave the project's form factor unusable, in the words the
 * designer refuses it with, so a wrong one is never stored. Form factors written for the project are
 * checked with the ones it is for, since one save can bring both.
 */
export default function formFactorProblem(
  saving: Readonly<Record<string, unknown>>,
  project: Readonly<Record<string, unknown>>,
): string | undefined {
  if (!(FORM_FACTOR in saving) && !(OWN_FORM_FACTORS in saving))
    return undefined;
  const values = { ...project, ...saving };
  // A project may clear its choice, or save the ones written for it before it chooses.
  const chosen = values[FORM_FACTOR] ?? undefined;
  const read = readFormFactors(
    chosen === undefined
      ? { ...values, [FORM_FACTOR]: [{ is: "web-app" }] }
      : values,
  );
  return "problem" in read ? read.problem : undefined;
}
