import {
  WEB_APP,
  isOneWebPage,
  lookOf,
  projectFormFactors,
} from "@corbits-builder/plugin";
import { readTokenSet } from "@corbits-builder/schemas/theme-tokens";
import plugin from "../plugin.ts";
import { BUILT_IN, formFactorInputs } from "./form-factors.ts";
import { CREATE_THEME_GUIDE, THEMES_GUIDE } from "./prompt.ts";
import { designThemes, linksScript } from "./skills.ts" with { type: "macro" };
import { withSet } from "./token-css.ts";

// What the design of a web app alone starts from.
const STARTER = BUILT_IN[WEB_APP]?.start ?? {};
const THEMES = designThemes();
const LINKS = linksScript();
const { design } = plugin;

/** What the designer's inputs are made from: the project's values, and the concept it designs. */
export type DesignSeed = {
  values: Readonly<Record<string, unknown>>;
  concept?: { label: string } | undefined;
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

/**
 * The designer's .inputs: start/ is the design a first pass copies into out/, the starter's page
 * and notes in the concept's theme or in the person's chosen design; theme/ is that theme's
 * foundations and an example page in it; and the guides to the themes and to making one.
 */
export default async function designInputs(
  _workspace: string,
  seed: DesignSeed,
): Promise<Record<string, string>> {
  const plain = await designInputsOf(seed);
  const formFactors = projectFormFactors(seed.values, BUILT_IN);
  // The designer's start refused form factors it cannot read.
  if (typeof formFactors === "string") throw new Error(formFactors);
  return isOneWebPage(formFactors)
    ? plain
    : formFactorInputs(plain, formFactors);
}

async function designInputsOf(
  seed: DesignSeed,
): Promise<Record<string, string>> {
  const guides = {
    "themes.md": THEMES_GUIDE,
    "create-a-theme.md": CREATE_THEME_GUIDE,
    "links.ts": LINKS,
  };
  const start = { ...STARTER };
  const read = readTokenSet({
    sets: seed.values[design.tokens.sets],
    use: seed.values[design.tokens.use],
  });
  if ("look" in read) {
    start["tokens.css"] = withSet(fileOf(STARTER, "tokens.css"), read.look);
    return { ...guides, ...within("start", start) };
  }
  // The designer's start refuses a saved set it cannot read, so only an absent one reaches here.
  if (read.reason !== "no sets" && read.reason !== "no set in use")
    throw new Error(
      `The project's design tokens are unreadable: ${read.reason}`,
    );
  const theme = themeOf(seed.concept?.label);
  if (theme === undefined) return { ...guides, ...within("start", start) };
  start["tokens.css"] = fileOf(theme, "tokens.css");
  start["styles.css"] = fileOf(theme, "styles.css");
  return {
    ...guides,
    ...within("start", start),
    "theme/DESIGN.md": fileOf(theme, "DESIGN.md"),
    "theme/example.html": fileOf(theme, "example.html"),
  };
}
