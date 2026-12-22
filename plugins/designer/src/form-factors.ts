import {
  designRecords,
  FORM_FACTOR,
  formFactorsIn,
  formFactorsText,
  partText,
  sizesText,
  WEB_APP,
  WRITTEN_FORM_FACTORS,
  writtenFormFactors,
  type FormFactorPart,
} from "@corbits-builder/plugin";
import type { FormFactorsGiven } from "./mockup/definition.ts";
import { designFormFactors } from "./skills.ts" with { type: "macro" };

type Part = FormFactorPart;
type Files = Readonly<Record<string, string>>;

const FILES = designFormFactors();
/** The form factors the plugin brings, each from its folder in assets/form-factors/. */
export const BUILT_IN = formFactorsIn(FILES);
// How to write a form factor of the project's own, for a call that names one Builder lacks.
const CREATE_ONE = FILES["create-form-factor/SKILL.md"] ?? "";

/**
 * The project values a mockup's formFactors save, or why they save nothing. An entry with more than
 * a name and a platform is one the project writes, kept with the others it wrote.
 */
export function formFactorValues(
  given: FormFactorsGiven | undefined,
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> | string {
  if (given === undefined || given.length === 0) return {};
  const wrote = Object.fromEntries(
    given.flatMap((entry) => {
      if (typeof entry === "string") return [];
      const { is, platform: _on, ...own } = entry;
      return Object.keys(own).length === 0 ? [] : [[is, own]];
    }),
  );
  const written = { ...Object(values[WRITTEN_FORM_FACTORS]), ...wrote };
  const own = writtenFormFactors(written, BUILT_IN);
  if (typeof own === "string") return own;
  const known = { ...BUILT_IN, ...own };
  const byName = new Map(
    Object.entries(known).flatMap(([is, { platforms }]) => [
      [is, { is }] as const,
      ...Object.keys(platforms).map(
        (platform) => [`${is}-${platform}`, { is, platform }] as const,
      ),
    ]),
  );
  const list = given.map((entry) => {
    if (typeof entry === "string") return byName.get(entry) ?? { is: entry };
    const { is, platform } = entry;
    return platform === undefined ? { is } : { is, platform };
  });
  const unknown = list.find(({ is }) => !Object.hasOwn(known, is));
  if (unknown !== undefined)
    return `${unknown.is} is not a form factor. The form factors are ${formFactorsText(known)}. When none fits, write it as below.\n\n${CREATE_ONE}`;
  return {
    [FORM_FACTOR]: list,
    ...(Object.keys(wrote).length === 0
      ? {}
      : { [WRITTEN_FORM_FACTORS]: written }),
  };
}

// The page of a form factor with no starting files of its own: the kit page's script, which shows
// #/name and #/name/state and opens dialogs and toasts, around one empty screen.
function barePage(kitPage: string) {
  const script = /<script>[\s\S]*<\/script>/.exec(kitPage)?.[0] ?? "";
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>App name mockup</title>
    <link rel="stylesheet" href="tokens.css" />
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main>
      <section data-screen="home">
        <div data-state="populated"></div>
      </section>
    </main>
    ${script}
  </body>
</html>
`;
}

/**
 * The designer's .inputs for these form factors, from the ones a web page starts from: form-factor/
 * holds each one's rules and sizes in a folder of its name, and start/ the shared look, the notes'
 * template and each one's own folder.
 */
export function formFactorInputs(
  plain: Files,
  parts: readonly Part[],
): Record<string, string> {
  const kit = (name: string) => plain[`start/${name}`] ?? "";
  const files: Record<string, string> = Object.fromEntries(
    Object.entries(plain).filter(([path]) => !path.startsWith("start/")),
  );
  files["start/tokens.css"] = kit("tokens.css");
  files["start/DESIGN.md"] = kit("DESIGN.md");
  for (const { key, rules, start } of parts) {
    for (const [path, text] of Object.entries(rules))
      files[`form-factor/${key}/${path}`] = text;
    const own: Files =
      Object.keys(start).length === 0
        ? { "index.html": barePage(kit("index.html")), "styles.css": "" }
        : start;
    for (const [path, text] of Object.entries(own)) {
      if (path === "tokens.css" || path === "DESIGN.md") continue;
      // One that starts from the kit takes the kit's rules as the concept's theme changed them.
      const themed =
        path === "styles.css" &&
        text === BUILT_IN[WEB_APP]?.start["styles.css"];
      const relinked =
        path === "index.html"
          ? text.replace('href="tokens.css"', 'href="../../tokens.css"')
          : text;
      files[`start/parts/${key}/${path}`] = themed ? kit(path) : relinked;
    }
  }
  return files;
}

// One form factor as its designer reads it: what it is, its rules and how its pictures are taken.
function brief({ key, label, sizes, rules }: Part) {
  const [first, ...others] = sizes;
  if (first === undefined) return "";
  const page = `out/parts/${key}/index.html`;
  const at = `.inputs/form-factor/${key}`;
  const shot = (route: string) =>
    `{"hash":"#/${route}","out":"out/.shots/${key}__${route}.png"}`;
  return `- ${label} (${key}), ${sizesText(sizes)}, in out/parts/${key}/. Its rules: ${at}/FORM-FACTOR.md${Object.hasOwn(rules, "PLATFORM.md") ? ` and ${at}/PLATFORM.md` : ""}. Its pictures, at ${String(first.width)}x${String(first.height)}: builder look ${page} --width ${String(first.width)} --height ${String(first.height)} --shots '[${shot("name")},${shot("name/state")}]'.${others.length === 0 ? "" : ` Look over its riskiest screen at ${sizesText(others)} too, without saving that picture.`} Its links: bun .inputs/links.ts ${page}.`;
}

const names = (parts: readonly Part[]) =>
  parts.map(({ label, key }) => `${label} (${key})`).join(", ");

function folder(
  parts: readonly Part[],
  kept: readonly Part[],
  rechosen: boolean,
) {
  const adding =
    kept.length === 0
      ? ""
      : `\nThis pass adds ${names(parts.filter((part) => !kept.includes(part)))} to a design that already holds ${names(kept)}. Leave the folders and pictures of ${names(kept)} and tokens.css as they are, and put any rule the new screens need in their own styles.css.`;
  const chosen = rechosen
    ? `\nThe person's chosen look ends .inputs/start/tokens.css. When out/tokens.css does not hold that same look, they chose it after this design was made: copy .inputs/start/tokens.css over it, then fit every form factor's screens to it and take all their pictures again.`
    : "";
  return `Your design is the folder out/: one design with the screens of each form factor the project is for, in a folder of its own.
${parts.map(brief).join("\n")}
Design each form factor's screens for it, by its rules and at its sizes; where a theme's page layout differs from those rules, the rules win. The preview draws the device, so never draw a device, its frame, its status bar or its system controls.
If out/ is empty, copy .inputs/start/ into it. If out/ holds a design but lacks a form factor's folder, copy that folder from .inputs/start/parts/. Otherwise change the design it holds.${adding}${chosen}
- tokens.css: the look every form factor shares, as design tokens under the names the kit's components read; the coder copies them into the app by name. Blocks marked as the person's look tweaks are their own changes and stay.
- DESIGN.md: a short template to fill in last, with each form factor's screens, states and flows under its name.
- index.html in a form factor's folder: one <section data-screen="name"> per screen, holding a <div data-state="populated">, its other states, then its dialogs and toasts. The page's script, which stays, shows #/name and #/name/state; a button's data-open or data-toast names the id of the dialog or toast it opens, and data-close closes its dialog. It links the shared look as ../../tokens.css.
- styles.css beside it: that form factor's own rules.
- .shots/: the pictures the person reviews, one of each route of each form factor, taken once the design is finished with the commands above (split into batches if needed). First move the old pictures of every form factor you change out of out/, so none stays.
Builder writes out/index.html itself.
bun .inputs/links.ts with a form factor's page lists every #/ link, data-open and data-toast whose screen, state, dialog or toast is missing, and every screen after the first that no #/ link outside it opens.`;
}

const idea = (parts: readonly Part[]) =>
  `This design is an idea the person compares side by side with others to pick a direction, so it is one static screen for each form factor (${names(parts)}): the one a person sees first there, as the only <section data-screen> in its index.html, with its populated state alone and no dialogs or toasts. Nothing needs to work, so its buttons and links may open nothing. bun .inputs/links.ts with a form factor's page and --idea checks that it is one screen.`;

// The form factors the newest version of a design on file holds, as Builder recorded them.
function onFile(values: Readonly<Record<string, unknown>>, title: string) {
  const [newest] = Object.values(designRecords(values))
    .filter((record) => record.title === title)
    .sort((a, b) => b.version - a.version);
  return newest === undefined || newest.parts.length === 0
    ? [WEB_APP]
    : newest.parts.map(({ key }) => key);
}

/**
 * One designer's pass over a design for these form factors: what its assignment says of its folder
 * in place of a web page's, and what the coordinator is told it makes. A pass over a design that
 * lacks some of them adds those and leaves the others as they are.
 */
export function formFactorPass(
  parts: readonly Part[],
  design: {
    label: string;
    filed: boolean;
    values: Readonly<Record<string, unknown>>;
    chosen: boolean;
    idea: boolean;
  },
) {
  const held = design.filed ? onFile(design.values, design.label) : [];
  const holds = parts.filter(({ key }) => held.includes(key));
  const adds = parts.filter((part) => !holds.includes(part));
  const kept = adds.length === 0 ? [] : holds;
  const works = adds.length === 0 ? parts : adds;
  const text = (of: readonly Part[]) => of.map(partText).join("; ");
  const verb = adds.length === 0 ? "works on" : "makes";
  const made = design.idea
    ? `one sample screen each for ${text(works)}; the same label without idea makes every screen`
    : `${verb} ${text(works)}`;
  const keeps =
    kept.length === 0
      ? ""
      : `; keeps ${text(kept)} as designed, so ask for any change to that in a later call`;
  return {
    said: `${design.label}: ${made}${keeps}. If the saved design lacks a form factor, mockup with the same label adds it`,
    assignment: {
      folder: folder(parts, kept, design.filed && design.chosen),
      idea: idea(works),
      look:
        kept.length > 0 && !design.chosen
          ? "It keeps the look it has, which is out/tokens.css."
          : undefined,
    },
  };
}
