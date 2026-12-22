import { type } from "arktype";
import { formFactorFiles } from "./skills.ts" with { type: "macro" };

/** The project value that says which kinds of screen the product is for. */
export const FORM_FACTOR = "design.form-factor";

/** The project value that holds the form factors written for this project, each its files by name. */
export const OWN_FORM_FACTORS = "design.form-factors";

/** The command that saves a project's form factors, as the coordinator's shell runs it. */
export const SAVE_FORM_FACTOR = `echo '{"${FORM_FACTOR}":[{"is":"phone-app","platform":"ios"}]}' > values.json && builder files save --values values.json`;

const BUILT_IN = formFactorFiles();
const START = "start/";
const PLATFORMS = "platforms/";

const Choices = type({
  "+": "reject",
  is: "string > 0",
  "platform?": "string > 0",
})
  .array()
  .atLeastLength(1);

type Choice = (typeof Choices.infer)[number];

const Sizes = type("string.json.parse").to(
  type({
    "+": "reject",
    name: "string > 0",
    width: "number.integer > 0",
    height: "number.integer > 0",
  })
    .array()
    .atLeastLength(1),
);

// The names are folders in the designer's workspace, so they are plain slugs.
const Own = type({
  "+": "reject",
  "[/^[a-z0-9]+(-[a-z0-9]+)*$/]": {
    "+": "reject",
    "FORM-FACTOR.md": "string > 0",
    "sizes.json": type("string").narrow((text, ctx) => {
      const sizes = Sizes(text);
      return sizes instanceof type.errors
        ? ctx.reject({ expected: `a list of sizes (${sizes.summary})` })
        : true;
    }),
  },
});

type Files = Readonly<Record<string, string>>;
type FormFactors = Readonly<Record<string, Files>>;

/** A form factor the project is for, with its files and the platform it runs on when the project names one. */
export type FormFactor = Choice & { files: Files };

/** The files under a folder of a form factor, by their path inside it. */
const under = (files: Files, folder: string) =>
  Object.fromEntries(
    Object.entries(files)
      .filter(([path]) => path.startsWith(folder))
      .map(([path, text]) => [path.slice(folder.length), text]),
  );

const platformsOf = (files: Files) =>
  Object.keys(under(files, PLATFORMS)).map((file) => file.replace(/\.md$/, ""));

const listed = (all: FormFactors) =>
  Object.entries(all)
    .map(([name, files]) => {
      const platforms = platformsOf(files);
      return platforms.length === 0
        ? name
        : `${name} (platforms: ${platforms.join(", ")})`;
    })
    .join(", ");

/** The form factors written for this project, or why the saved ones cannot be used. */
function ownFormFactors(value: unknown): FormFactors | string {
  if (value === null || value === undefined) return {};
  const own = Own(value);
  if (own instanceof type.errors)
    return `the saved ${OWN_FORM_FACTORS} is unreadable (${own.summary})`;
  const taken = Object.keys(own).find((name) => Object.hasOwn(BUILT_IN, name));
  return taken === undefined
    ? own
    : `the saved ${OWN_FORM_FACTORS} has a ${taken}, the name of a built-in one`;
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
${SAVE_FORM_FACTOR}`,
  });
  if (typeof own === "string") return refused(own);
  const value = values[FORM_FACTOR];
  if (value === null || value === undefined)
    return refused(`no ${FORM_FACTOR} is saved`);
  const choices = Choices(value);
  if (choices instanceof type.errors)
    return refused(
      `the saved ${FORM_FACTOR} is unreadable (${choices.summary})`,
    );
  const formFactors: FormFactor[] = [];
  for (const choice of choices) {
    const { is, platform } = choice;
    const files = Object.hasOwn(all, is) ? all[is] : undefined;
    if (files === undefined) return refused(`there is no form factor ${is}`);
    if (platform !== undefined && !platformsOf(files).includes(platform))
      return refused(`${is} has no platform ${platform}`);
    formFactors.push({ ...choice, files });
  }
  return { formFactors };
}

/** What a first pass copies into out/: the files of the first form factor that has some. */
export function startFiles(
  formFactors: readonly FormFactor[],
): Files | undefined {
  for (const { files } of formFactors) {
    const start = under(files, START);
    if (Object.keys(start).length > 0) return start;
  }
  return undefined;
}

/** Each form factor's rules and sizes, with its chosen platform's rules, by name/path. */
export function formFactorInputs(formFactors: readonly FormFactor[]) {
  const inputs: Record<string, string> = {};
  for (const { is, platform, files } of formFactors) {
    for (const [path, text] of Object.entries(files)) {
      const seeded = path.startsWith(PLATFORMS)
        ? path === `${PLATFORMS}${platform}.md`
        : !path.startsWith(START);
      if (seeded) inputs[`${is}/${path}`] = text;
    }
  }
  return inputs;
}
