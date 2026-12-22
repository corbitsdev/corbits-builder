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

// The web app form factor's starting files: what a design starts from when no form factor is saved.
export const designStarterFiles = (): Record<string, string> =>
  Object.fromEntries(
    files(join(FORM_FACTORS, "web-app", "start")).sort(([a], [b]) =>
      a.localeCompare(b),
    ),
  );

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
