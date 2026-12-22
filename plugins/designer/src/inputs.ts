import { lookOf } from "@corbits-builder/plugin";
import { formFactorKey } from "@corbits-builder/schemas/form-factor";
import { readTokenSet } from "@corbits-builder/schemas/theme-tokens";
import plugin from "../plugin.ts";
import {
  formFactorFile,
  formFactorInputs,
  readFormFactors,
  startFiles,
  webStartFiles,
} from "./form-factors.ts";
import { CREATE_THEME_GUIDE, THEMES_GUIDE } from "./prompt.ts";
import { designThemes, linksScript } from "./skills.ts" with { type: "macro" };
import { withSet } from "./token-css.ts";

const THEMES = designThemes();
const LINKS = linksScript();
const { design } = plugin;

/** What the designer's inputs are made from: the project's values, and the concept it designs. */
export type DesignSeed = {
  values: Readonly<Record<string, unknown>>;
  concept?: { label: string; formFactors?: readonly string[] } | undefined;
};

// The theme a concept's label names, when it names one of the looks this plugin declares.
function themeOf(label: string | undefined) {
  const look = label === undefined ? undefined : lookOf(design, label);
  return look?.theme === undefined ? undefined : THEMES[look.theme];
}

const within = (prefix: string, files: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(files).map(([path, text]) => [`${prefix}/${path}`, text]),
  );

function fileOf(files: Readonly<Record<string, string>>, name: string) {
  const text = files[name];
  if (text === undefined) throw new Error(`The designer ships no ${name}`);
  return text;
}

// The kit's own token values, under the names the coder copies, for a design with no theme yet.
const DEFAULT_TOKENS = fileOf(webStartFiles(), "tokens.css");

/** The form factor the designer's start chose for the design; none in a project that saved none. */
function formFactorFor({ values, concept }: DesignSeed) {
  const [chosen] = concept?.formFactors ?? [];
  if (chosen === undefined) return undefined;
  const settled = readFormFactors(values);
  if ("problem" in settled) throw new Error(settled.problem);
  return settled.formFactors.find((each) => formFactorKey(each) === chosen);
}

/**
 * The designer's .inputs: form-factor/ holds the rules and sizes of the form factor the design is
 * for; start/ is what a first pass copies into out/, the form factor's starting files in the concept's
 * theme or in the person's chosen design; theme/ is that theme's foundations and an
 * example page in it; and the guides to the themes and to making one. A form factor with no starting
 * files has no start/, and its tokens are in theme/tokens.css. A project that saved no form factor
 * has no form-factor/, and starts from the web app's files.
 */
export default async function designInputs(
  _workspace: string,
  seed: DesignSeed,
): Promise<Record<string, string>> {
  const formFactor = formFactorFor(seed);
  const start =
    formFactor === undefined ? webStartFiles() : startFiles(formFactor);
  const shared = {
    "themes.md": THEMES_GUIDE,
    "create-a-theme.md": CREATE_THEME_GUIDE,
    "links.ts": LINKS,
    ...(formFactor === undefined
      ? {}
      : {
          // Builder puts this in the design's folder when it files the design.
          "form-factor.json": formFactorFile(formFactor),
          ...within("form-factor", formFactorInputs(formFactor)),
        }),
  };
  const startIn = (tokens: string, styles?: string) =>
    start === undefined
      ? { "theme/tokens.css": tokens }
      : within("start", {
          ...start,
          "tokens.css": tokens,
          ...(styles === undefined ? {} : { "styles.css": styles }),
        });
  const read = readTokenSet({
    sets: seed.values[design.tokens.sets],
    use: seed.values[design.tokens.use],
  });
  if ("look" in read)
    return { ...shared, ...startIn(withSet(DEFAULT_TOKENS, read.look)) };
  // The designer's start refuses a saved set it cannot read, so only an absent one reaches here.
  if (read.reason !== "no sets" && read.reason !== "no set in use")
    throw new Error(
      `The project's design tokens are unreadable: ${read.reason}`,
    );
  const theme = themeOf(seed.concept?.label);
  if (theme === undefined) return { ...shared, ...startIn(DEFAULT_TOKENS) };
  return {
    ...shared,
    ...startIn(fileOf(theme, "tokens.css"), fileOf(theme, "styles.css")),
    "theme/DESIGN.md": fileOf(theme, "DESIGN.md"),
    // The example is a web page, so only a design that starts from one gets it.
    ...(start === undefined
      ? {}
      : { "theme/example.html": fileOf(theme, "example.html") }),
  };
}
