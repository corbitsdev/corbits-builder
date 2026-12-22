import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// Bun macros: they run when an agent bundle is built, so the form factors and themes ship inside the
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

const foldersIn = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

const FORM_FACTORS = join(import.meta.dir, "..", "assets", "form-factors");

// Each form factor's files by its folder's name.
export const formFactorFiles = (): Record<string, Record<string, string>> =>
  Object.fromEntries(
    foldersIn(FORM_FACTORS).map((name) => [
      name,
      Object.fromEntries(
        files(join(FORM_FACTORS, name)).sort(([a], [b]) => a.localeCompare(b)),
      ),
    ]),
  );

// The kit's own token values, under the names the coder copies, for a design with no theme yet.
export const defaultTokens = (): string =>
  readFileSync(join(FORM_FACTORS, "web-app", "start", "tokens.css"), "utf8");

const THEMES = join(import.meta.dir, "..", "assets", "themes");

export const designThemeIds = (): string[] => foldersIn(THEMES);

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
