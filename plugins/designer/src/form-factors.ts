import { type } from "arktype";
import {
  FORM_FACTOR,
  formFactorKey,
  formFactorsIn,
  formFactorsText,
  formFactorText,
  SavedFormFactors,
  sizesText,
  WEB_APP,
  WRITTEN_FORM_FACTORS,
  writtenFormFactors,
  type FormFactorEntry,
  type ProjectFormFactor,
} from "@corbits-builder/plugin";
import { FormFactorSize } from "@corbits-builder/schemas/artifact";
import type { FormFactorsGiven } from "./mockup/definition.ts";
import { formFactorFiles } from "./skills.ts" with { type: "macro" };

type Files = Readonly<Record<string, string>>;

const FILES = formFactorFiles();
/** The form factors the plugin brings, each from its folder in assets/form-factors/. */
export const BUILT_IN = formFactorsIn(FILES);
// How to write a form factor of the project's own, for a call that names one Builder lacks.
const CREATE_ONE = FILES["create-form-factor/SKILL.md"] ?? "";

// The frames the plugin brings, each from its folder in assets/form-factors/frames/: a page that
// fills whatever size it is shown at, and the room it keeps around the screen.
type Frame = {
  html: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  radius: number;
};
const FRAMES = new Map(
  Object.entries(FILES).flatMap(([path, text]): [string, Frame][] => {
    const name = /^frames\/([^/]+)\/frame\.json$/.exec(path)?.[1];
    if (name === undefined) return [];
    const html = FILES[`frames/${name}/frame.html`] ?? "";
    return [[name, { ...(JSON.parse(text) as Omit<Frame, "html">), html }]];
  }),
);

/**
 * A form factor as written, with a frame it names replaced by that one of Builder's, which takes the
 * room it keeps around the first size. Or why it has no frame.
 */
function withFrame(
  is: string,
  own: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> | string {
  const { frame: named, ...rest } = own;
  const builders = [...FRAMES.keys()].join(" and ");
  if (own["basedOn"] !== undefined)
    return named === undefined
      ? own
      : `${is} is based on one of Builder's form factors, whose device the preview draws. Leave frame out, or write ${is} whole.`;
  if (named === undefined)
    return `${is} has no frame, so the preview would show it in a plain box. Give it frame: the name of one of Builder's frames, which are ${builders}, or one you write as an object with html, width, height, left and top.`;
  if (typeof named !== "string") return own;
  const frame = FRAMES.get(named);
  if (frame === undefined)
    return `${named} is not one of Builder's frames, which are ${builders}. Name one of them, or write the frame as an object.`;
  const [screen]: unknown[] = Array.isArray(own["sizes"]) ? own["sizes"] : [];
  // Without a usable size the form factor is refused for that, which says more.
  if (!FormFactorSize.allows(screen)) return rest;
  const { html, left, top, right, bottom, radius } = frame;
  return {
    ...rest,
    frame: {
      html,
      width: left + screen.width + right,
      height: top + screen.height + bottom,
      left,
      top,
      radius,
    },
  };
}

const byKey = (entries: readonly FormFactorEntry[]) =>
  new Map(entries.map((entry) => [formFactorKey(entry), entry]));

/**
 * The project values a mockup's formFactors save, or why they save nothing. Drops take from what the
 * project had and what the call names is then added, so order does not matter, nor sending it twice.
 * An entry with more than a name and a platform is one the project writes, kept with the others it
 * wrote. adds holds those the call names, by key.
 */
export function formFactorValues(
  given: FormFactorsGiven | undefined,
  values: Readonly<Record<string, unknown>>,
  designed: boolean,
):
  | { save: Record<string, unknown>; adds: ReadonlyMap<string, unknown> }
  | string {
  if (given === undefined || given.length === 0)
    return { save: {}, adds: new Map() };
  const entries = given.map((entry) =>
    typeof entry === "string" ? { is: entry } : entry,
  );
  const wrote = entries.flatMap(({ is, platform: _on, drop: _drop, ...own }) =>
    Object.keys(own).length === 0 ? [] : [{ is, own }],
  );
  // One written again keeps the platforms it had.
  const written: Record<string, { platforms?: Record<string, string> }> = {
    ...Object(values[WRITTEN_FORM_FACTORS]),
  };
  for (const { is, own: sent } of wrote) {
    const own = withFrame(is, sent);
    if (typeof own === "string") return own;
    const platforms = { ...written[is]?.platforms, ...sent.platforms };
    written[is] =
      Object.keys(platforms).length > 0 ? { ...own, platforms } : own;
  }
  const own = writtenFormFactors(written, BUILT_IN);
  if (typeof own === "string") return own;
  const known = { ...BUILT_IN, ...own };
  const onEach = (is: string): FormFactorEntry[] => {
    const platforms = Object.keys(known[is]?.platforms ?? {});
    return platforms.length === 0
      ? [{ is }]
      : platforms.map((platform) => ({ is, platform }));
  };
  const exact = byKey(Object.keys(known).flatMap(onEach));
  const unknown = entries.flatMap((entry) =>
    exact.has(formFactorKey(entry)) || Object.hasOwn(known, entry.is)
      ? []
      : `${entry.is} is not a form factor.`,
  );
  if (unknown.length > 0)
    return `${[...new Set(unknown)].join(" ")} The form factors are ${formFactorsText(known)}. When none fits, write it as below.\n\n${CREATE_ONE}`;
  const saved = SavedFormFactors(values[FORM_FACTOR]);
  // A project with a design and nothing saved is for the web.
  const web = designed ? [{ is: WEB_APP }] : [];
  const list = byKey(saved instanceof type.errors ? web : saved);
  // The ones an entry names: without a platform, every one it has.
  const named = ({ is, platform }: FormFactorEntry) => {
    const one = exact.get(formFactorKey({ is, platform }));
    if (one !== undefined) return [one];
    return platform === undefined ? onEach(is) : [{ is, platform }];
  };
  const adds = byKey(entries.filter(({ drop }) => !drop).flatMap(named));
  // One saved before it had platforms goes by its name alone.
  const drops = entries
    .filter(({ drop }) => drop)
    .flatMap((entry) => [entry, ...named(entry)]);
  for (const key of drops.map(formFactorKey))
    if (!adds.has(key)) list.delete(key);
  for (const [key, one] of adds) list.set(key, one);
  const save = {
    [FORM_FACTOR]: [...list.values()],
    ...(wrote.length === 0 ? {} : { [WRITTEN_FORM_FACTORS]: written }),
  };
  return { save, adds };
}

// The page's script hides a screen with this attribute, which a screen's own display would undo.
const HIDDEN = "[hidden] {\n  display: none !important;\n}\n";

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
  formFactors: readonly ProjectFormFactor[],
): Record<string, string> {
  const kit = (name: string) => plain[`start/${name}`] ?? "";
  const files: Record<string, string> = Object.fromEntries(
    Object.entries(plain).filter(([path]) => !path.startsWith("start/")),
  );
  files["start/tokens.css"] = kit("tokens.css");
  files["start/DESIGN.md"] = kit("DESIGN.md").replace(
    "`#/<name>` in index.html",
    "`form-factors/<form factor>/index.html#/<name>`",
  );
  for (const { key, rules, start } of formFactors) {
    for (const [path, text] of Object.entries(rules))
      files[`form-factor/${key}/${path}`] = text;
    const own: Files =
      Object.keys(start).length === 0
        ? { "index.html": barePage(kit("index.html")), "styles.css": HIDDEN }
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
      files[`start/form-factors/${key}/${path}`] = themed
        ? kit(path)
        : relinked;
    }
  }
  return files;
}

// One form factor as its designer reads it: what it is, its rules and how its pictures are taken.
function brief({ key, label, sizes, rules }: ProjectFormFactor) {
  const [first, ...others] = sizes;
  if (first === undefined) return "";
  const page = `out/form-factors/${key}/index.html`;
  const at = `.inputs/form-factor/${key}`;
  const shot = (route: string) =>
    `{"hash":"#/${route}","out":"out/.shots/${key}__${route}.png"}`;
  return `- ${label} (${key}), ${sizesText(sizes)}, in out/form-factors/${key}/. Its rules: ${at}/FORM-FACTOR.md${Object.hasOwn(rules, "PLATFORM.md") ? ` and ${at}/PLATFORM.md` : ""}. Its pictures, at ${String(first.width)}x${String(first.height)}: builder look ${page} --width ${String(first.width)} --height ${String(first.height)} --shots '[${shot("name")},${shot("name/state")}]'.${others.length === 0 ? "" : ` Look over its riskiest screen at ${sizesText(others)} too, without saving that picture.`} Its links: bun .inputs/links.ts ${page}.`;
}

const names = (formFactors: readonly ProjectFormFactor[]) =>
  formFactors.map(({ label, key }) => `${label} (${key})`).join(", ");

function folder(formFactors: readonly ProjectFormFactor[], rechosen: boolean) {
  const chosen = rechosen
    ? `\nThe person's chosen look ends .inputs/start/tokens.css. When out/tokens.css does not hold that same look, they chose it after this design was made: copy .inputs/start/tokens.css over it, then fit every form factor's screens to it and take all their pictures again.`
    : "";
  return `Your design is the folder out/: one design with the screens of each form factor the project is for, in a folder of its own.
${formFactors.map(brief).join("\n")}
Design each form factor's screens for it, by its rules and at its sizes; where a theme's page layout differs from those rules, the rules win. The preview draws the device, so never draw a device, its frame, its status bar or its system controls.
If out/ is empty, copy .inputs/start/ into it. If out/ holds a design but lacks a form factor's folder, copy that folder from .inputs/start/form-factors/ and design its screens in the look out/tokens.css has. Otherwise change the design it holds.${chosen}
- tokens.css: the look every form factor shares, as design tokens under the names the kit's components read; the coder copies them into the app by name. Blocks marked as the person's look tweaks are their own changes and stay.
- DESIGN.md: a short template to fill in last, with each form factor's screens, states and flows under its name.
- index.html in a form factor's folder: one <section data-screen="name"> per screen, holding a <div data-state="populated">, its other states, then its dialogs and toasts. The page's script, which stays, shows #/name and #/name/state; a button's data-open or data-toast names the id of the dialog or toast it opens, and data-close closes its dialog. It links the shared look as ../../tokens.css.
- styles.css beside it: that form factor's own rules.
- .shots/: the pictures the person reviews, one of each route of each form factor, taken once the design is finished with the commands above (split into batches if needed). First move the old pictures of every form factor you change out of out/, so none stays. Then save #/name as out/.shots/<key>__name.png and #/name/state as out/.shots/<key>__name/state.png, a state's picture in the folder of its screen, where <key> is the name of the form factor's folder.
Builder writes out/index.html itself.
bun .inputs/links.ts with a form factor's page lists every #/ link, data-open and data-toast whose screen, state, dialog or toast is missing, and every screen after the first that no #/ link outside it opens.`;
}

const idea = (formFactors: readonly ProjectFormFactor[]) =>
  `This design is an idea the person compares side by side with others to pick a direction, so it is one static screen for each form factor (${names(formFactors)}): the one a person sees first there, as the only <section data-screen> in its index.html, with its populated state alone and no dialogs or toasts. Nothing needs to work, so its buttons and links may open nothing. bun .inputs/links.ts with a form factor's page and --idea checks that it is one screen.`;

/**
 * What the coordinator is told at each start: all the project is for, and, when the call adds some,
 * how to drop the others.
 */
export function projectIsFor(
  formFactors: readonly ProjectFormFactor[],
  adds: ReadonlyMap<string, unknown>,
) {
  const list = (each: readonly ProjectFormFactor[]) =>
    each.map(({ label }) => label).join("; ");
  const all = `. The project is for: ${list(formFactors)}`;
  const kept = formFactors.filter(({ key }) => adds.size > 0 && !adds.has(key));
  if (kept.length === 0) return all;
  return `${all}. Kept from before: ${list(kept)}. If the person no longer wants one, stop this designer and start again with ${kept.map(({ key }) => `{ "is": "${key}", "drop": true }`).join(" or ")} added to formFactors`;
}

/**
 * One designer's pass over a design for these form factors: what its assignment says of its folder
 * in place of a web page's, what the coordinator is told it makes, and what its design is filed for.
 */
export function formFactorPass(
  formFactors: readonly ProjectFormFactor[],
  design: { label: string; filed: boolean; chosen: boolean; idea: boolean },
) {
  const each = formFactors
    .map(
      (factor) => `${formFactorText(factor)}, in form-factors/${factor.key}/`,
    )
    .join("; ");
  const makes = design.idea
    ? `one sample screen each for ${each}; the same label without idea makes every screen`
    : `the screens of ${each}`;
  return {
    said: `${design.label}: ${makes}. If the saved design lacks a form factor, mockup with the same label adds it`,
    assignment: {
      folder: folder(formFactors, design.filed && design.chosen),
      idea: idea(formFactors),
      webPage: formFactors.some(({ key }) => key === WEB_APP),
    },
    formFactors: formFactors.map(
      ({ rules: _rules, start: _start, ...factor }) => factor,
    ),
  };
}
