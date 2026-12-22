import { lookOf, taskMessage } from "@corbits-builder/plugin";
import type { DesignNotes } from "@corbits-builder/schemas/theme-tokens";
import plugin from "../plugin.ts";
import { startFiles, type FormFactor } from "./form-factors.ts";
import { designThemeDocs } from "./skills.ts" with { type: "macro" };

/** What a mockup call gives each of its designers besides its concept. */
export type DesignTask = {
  instruction: string;
  lookIdeas: string;
  idea?: true | undefined;
  audience?: string | undefined;
  screens?: readonly string[] | undefined;
};

export type ChosenDesign = {
  notes?: DesignNotes | undefined;
  answers?: string | undefined;
};

const THEME_DOCS = designThemeDocs();

// The filed documents a designer works from, read-only in its workspace.
export const DESIGNER_INPUTS = [
  "problem_brief",
  "approaches",
  "product_requirements",
] as const;

const FILES_TO_COPY = `If it is empty, copy .inputs/start/ into it; otherwise change the design it holds.`;
const NO_FILES = `If it is empty, start it with index.html, which you write, a styles.css of your own and a copy of .inputs/theme/tokens.css; otherwise change the design it holds.`;

const PAGE_SCRIPT = "The page's script, which stays, shows";
const OWN_SCRIPT =
  "The page links both stylesheets, and a short script you write in it shows";

// The design is a folder the browser opens as it is, so the page's own script does what a mockup
// needs: the hash picks the screen and its state, and data attributes open dialogs and toasts.
const folder = (starts: boolean) =>
  `Your design is the folder out/. ${starts ? FILES_TO_COPY : NO_FILES}
- index.html: one <section data-screen="name" data-form-factor="form factor"> per screen, naming the folder in .inputs/form-factor/ it is designed for, and holding a <div data-state="populated">, its other states, then its dialogs and toasts. ${starts ? PAGE_SCRIPT : OWN_SCRIPT} #/name and #/name/state, one screen in one state at a time and the first screen when there is no hash; a button's data-open or data-toast names the id of the dialog or toast it opens, and data-close closes its dialog.
- tokens.css: the design tokens, under the names the kit's components read; the coder copies them into the app by name. Blocks marked as the person's look tweaks are their own changes and stay.
- styles.css: the component rules, with this product's rules added at the end.
- form-factor.json: the form factors this design has screens for and their sizes, copied from each one's sizes.json: [{ "is": "form factor", "sizes": [{ "name": "size", "width": 0, "height": 0 }] }].
- DESIGN.md: ${starts ? "a short template to fill in last" : "written last: ## Overview (who uses it, its main job and how it should feel), ## Screens (each screen's name, #/name, what it is for and what the mockup fakes) and ## Flows (each job from its first screen to its result)"}.
- .shots/: the pictures the person reviews, a PNG of each route at the first size in its form factor's sizes.json, taken once the design is finished. Take pictures only at that form factor's sizes. First move any .shots/ from an earlier pass out of out/, so no old picture stays. Then save #/name as out/.shots/name.png and #/name/state as out/.shots/name/state.png with builder look --shots (split into batches if needed).
bun .inputs/links.ts lists every #/ link, data-open and data-toast whose screen, state, dialog or toast is missing, and every screen after the first that no #/ link outside it opens.`;

// An idea is compared side by side with others to pick a direction, and is worth only the minutes
// that takes; the picked one grows into the full design on a later pass.
const IDEA = `This design is an idea the person compares side by side with others to pick a direction, so it is one static screen: the one a person sees first, as the only <section data-screen> in index.html, with its populated state alone and no dialogs or toasts. Nothing needs to work, so its buttons and links may open nothing. bun .inputs/links.ts --idea checks that it is one screen.`;

/**
 * The full theme a concept's label names: a look that is a theme itself, with the foundations its
 * DESIGN.md lays down. A designer draws only from one of these or from a theme it creates, since a
 * look without concrete layout rules comes out as a wireframe.
 */
export function fullTheme(label: string) {
  const look = lookOf(plugin.design, label);
  if (look === undefined || look.id !== look.theme) return undefined;
  const foundations = THEME_DOCS[look.id];
  if (foundations === undefined) return undefined;
  return { label: look.label, foundations };
}

// It names the look, not what out/ starts from, since a later pass changes the design an earlier
// one left. A chosen design already lives in tokens.css, so its tokens stay verbatim and
// concept.direction cannot override them.
function look(
  concept: { label: string; direction: string },
  chosen: boolean,
  starts: boolean,
) {
  if (chosen)
    return "It uses the person's chosen design, already seeded into tokens.css. Keep those seeded tokens in tokens.css verbatim; do not regenerate or replace the theme.";
  const theme = fullTheme(concept.label);
  if (theme && !starts)
    return `It takes its colors, type, corners, shadows and motion from the ${theme.label} theme: .inputs/theme/DESIGN.md holds its foundations and .inputs/theme/tokens.css its tokens. The theme's Layout section is for web pages, so leave it out and follow FORM-FACTOR.md.`;
  if (theme)
    return `It builds on the ${theme.label} theme: .inputs/theme/DESIGN.md holds its foundations and .inputs/theme/example.html a sample app in it.`;
  return `It takes a theme of its own; tokens.css starts with the kit's plain defaults. Make the theme first with .inputs/create-a-theme.md, from this direction, the person's ideas below and the project's brand values: ${concept.direction}`;
}

// A quick design's tokens alone would make six recolors of one page, so its layout goes with it.
function layoutOf({ home, layout }: DesignNotes) {
  return `The chosen design comes with a layout, which this mockup follows: navigation: ${layout.navigation}; where color lives: ${layout.color}; surfaces: ${layout.surfaces}; density: ${layout.density}. It is seen first in its ${home} scheme.`;
}

// The inputs module already puts the chosen design in tokens.css. The designer only builds on it.
function chosenDesign(chosen: ChosenDesign | undefined) {
  if (chosen === undefined) return [];
  const seeded =
    "The person chose a design for their app. Its tokens end tokens.css, after the comment /* The person's chosen design. */. Its colors, corners, fonts, spacing and motion stay as they are; add only role tokens it lacks.";
  const said = [seeded];
  if (chosen.notes !== undefined) said.push(layoutOf(chosen.notes));
  if (chosen.answers !== undefined) said.push(chosen.answers);
  return said;
}

function formFactorsText(
  formFactors: readonly FormFactor[],
  others: readonly string[],
) {
  const named = formFactors.map(({ is, platform }) =>
    platform === undefined ? is : `${is} on ${platform}`,
  );
  const alone =
    others.length === 0
      ? ""
      : ` The project is also for ${others.join(" and ")}, which gets a design of its own, so this one has no screens, pictures or form-factor.json entry for it, whatever the documents and project values list.`;
  return `What it is designed for: ${named.join(", ")}. The rules and sizes of each are in its folder in .inputs/form-factor/.${alone}`;
}

/**
 * What a designer's assignment says after its documents: the concept it designs, the form factors it is for and the
 * project's others, which it leaves out, that it is one
 * screen when it is an idea, the design the person chose when they chose one and its layout, the person's own ideas for the look in their
 * words, who it is for and its screens when the call names them, and what to design or change.
 */
export function conceptAssignment(
  concept: { label: string; direction: string },
  { instruction, lookIdeas, idea, audience, screens }: DesignTask,
  chosen: ChosenDesign | undefined,
  formFactors: readonly FormFactor[],
  others: readonly string[] = [],
) {
  const starts = startFiles(formFactors) !== undefined;
  return [
    `The design: ${concept.label}. ${look(concept, chosen !== undefined, starts)}`,
    formFactorsText(formFactors, others),
    folder(starts),
    ...(idea === true ? [IDEA] : []),
    ...chosenDesign(chosen),
    `The person's ideas for the look, in their words: ${lookIdeas.trim()}`,
    ...(audience === undefined ? [] : [`Who it is for: ${audience.trim()}`]),
    ...(screens === undefined
      ? []
      : [
          `The screens to design:\n${screens.map((screen) => `- ${screen.trim()}`).join("\n")}`,
        ]),
    taskMessage(instruction),
  ].join("\n\n");
}
