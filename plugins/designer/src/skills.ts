import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// Bun macros: they run when an agent bundle is built, so the starter and themes ship inside the
// workflow package, each as its directory's files keyed by path.
const files = (root: string, directory = root): [string, string][] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(root, join(directory, entry.name))
      : [
          [
            relative(root, join(directory, entry.name)),
            readFileSync(join(directory, entry.name), "utf8"),
          ],
        ],
  );

const FORM_FACTORS = join(import.meta.dir, "..", "assets", "form-factors");

// Every built-in form factor's files by path, under the folder named for it: FORM-FACTOR.md,
// sizes.json, and when it has them its platforms/ and the start/ files a first design copies. Beside
// them, create-form-factor/SKILL.md says how to write one.
export const formFactorFiles = (): Record<string, string> =>
  Object.fromEntries(
    files(FORM_FACTORS).sort(([a], [b]) => a.localeCompare(b)),
  );

// The web app form factor's starting files: what the design of a web app alone starts from.
export const designStarterFiles = (): Record<string, string> =>
  Object.fromEntries(
    files(join(FORM_FACTORS, "web-app", "start")).sort(([a], [b]) =>
      a.localeCompare(b),
    ),
  );

// The web app form factor's rules as the designer's instructions take them: its layout rules, and
// what to look over besides the pictures. A design filed before any form factor was saved is for a web app.
export const webAppRules = (): { layout: string[]; check: string } => {
  const rules = readFileSync(
    join(FORM_FACTORS, "web-app", "FORM-FACTOR.md"),
    "utf8",
  );
  const section = (name: string) =>
    (rules.split(`## ${name}\n`)[1] ?? "").split(/^## /m)[0]?.trim() ?? "";
  return {
    layout: section("Layout").split("\n"),
    check: section("Check"),
  };
};

const THEMES = join(import.meta.dir, "..", "assets", "themes");

export const designThemeIds = (): string[] =>
  readdirSync(THEMES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

// Each theme's DESIGN.md by its id, without its sample screens, for the designer's looks skill.
export const designThemeDocs = (): Record<string, string> =>
  Object.fromEntries(
    designThemeIds().map((id) => [
      id,
      readFileSync(join(THEMES, id, "DESIGN.md"), "utf8"),
    ]),
  );

export const createThemeSkill = (): string =>
  readFileSync(
    join(import.meta.dir, "..", "skills", "create-theme", "SKILL.md"),
    "utf8",
  );

// The script a designer runs on its page before it replies.
export const linksScript = (): string =>
  readFileSync(join(import.meta.dir, "links.ts"), "utf8");

// The design themes a concept can start from, keyed by the catalog's concept id: each its
// DESIGN.md, tokens.css, styles.css and an example.html of one sample app. Every theme shares the
// styles.css and example.html at the root of assets/themes/; a theme's own styles.css adds its rules after
// the shared ones.
export const designThemes = (): Record<string, Record<string, string>> => {
  const styles = readFileSync(join(THEMES, "styles.css"), "utf8");
  const example = readFileSync(join(THEMES, "example.html"), "utf8");
  return Object.fromEntries(
    designThemeIds().map((id) => {
      const own = Object.fromEntries(files(join(THEMES, id)));
      const extra = own["styles.css"];
      return [
        id,
        {
          ...own,
          "styles.css": extra === undefined ? styles : `${styles}\n${extra}`,
          "example.html": example,
        },
      ];
    }),
  );
};
