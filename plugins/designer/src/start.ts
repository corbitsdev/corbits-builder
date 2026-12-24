import { type } from "arktype";
import {
  defineStarter,
  FORM_FACTOR,
  isOneWebPage,
  projectFormFactors,
  StartRefusal,
  WRITTEN_FORM_FACTORS,
} from "@corbits-builder/plugin";
import {
  DesignConcept,
  isDesignFolder,
} from "@corbits-builder/schemas/artifact";
import { readTokenSet } from "@corbits-builder/schemas/theme-tokens";
import plugin from "../plugin.ts";
import { CUSTOM_SET } from "./design-application/guided.ts";
import { conceptAssignment, DESIGNER_INPUTS, fullTheme } from "./contract.ts";
import {
  BUILT_IN,
  formFactorPass,
  formFactorValues,
  projectIsFor,
} from "./form-factors.ts";
import { lookAnswers } from "./look-answers.ts";
import { FormFactorsGiven } from "./mockup/definition.ts";

const { design, actions } = plugin;

// The inputs module writes the set in use into the design's tokens.css. The start reads them to
// refuse a set it could not write.
const THEME = "design.theme";
const TOKENS = "design.tokens";

// The guided path saves these beside its set of tokens, which the mockup's look comes from, and
// with comments sent on the way there.
const SLIDERS = "design.sliders";
const OVERRIDES = "design.overrides";

// The person's layout answers shape a mockup's screens, not its look, so they leave a theme needed.
const LAYOUT_PREFIX = "layout.";

// The project values that carry the person's brand.
const BRAND = actions.mockup.reads.filter(
  (name) => !name.startsWith(LAYOUT_PREFIX),
);

const malformedTokens = (reason: string) =>
  `No designer was started: the project's ${TOKENS} and ${THEME} do not form a readable set of design tokens with one in use (${reason}). Have the person choose their design again with designer design-application.`;

const NO_GUIDANCE =
  "Nothing says what to design: the project has no filed product requirements and no app, and the call has no audience and screens. Save the product requirements first, or pass audience (who uses it and what for) and screens (each screen and what it is for), asking the person what the conversation has not said.";

const noTheme = (label: string) =>
  `${label} has no theme. Use one of the themes by its exact label (${design.looks.map(({ label }) => label).join(", ")}), have the person choose their look with designer design-application, save their brand guidelines, fonts or colors on the project, or set createTheme: true when they asked for a look of their own.`;

// A label that is none of the filed designs starts a second design the person must compare with
// them, so it starts only when the call says the person asked for one, as an idea always is.
const notOnFile = (label: string, onFile: readonly string[]) =>
  `No designer was started: ${JSON.stringify(label)} is a new name, and the project's designs are ${onFile.map((name) => JSON.stringify(name)).join(", ")}. To change one, use its name as the label. When the person asked for another design to compare, set anotherDesign: true.`;

const saved = (value: unknown) =>
  value !== null && value !== undefined && value !== "";

const Input = type({
  instruction: "string",
  lookIdeas: "string",
  concepts: DesignConcept.array().exactlyLength(1),
  "createTheme?": "true",
  "anotherDesign?": "true",
  "idea?": "true",
  "audience?": "string",
  "screens?": "string[]",
  "formFactors?": FormFactorsGiven,
});

const NO_FORM_FACTORS =
  "Give formFactors: the kinds of screen the project is for, web-app, watch-app, phone-app-ios, phone-app-android, or phone-app for both, or a name of its own for a screen none of these fits, such as menu-bar-panel. Ask the person when it is unclear. It tells the designer what kind of screen to design for, so a phone app is not drawn as a web page.";

/**
 * What a designer cannot start without, each with the ways to supply it: a theme for the concept,
 * from one of the themes, the design the person chose, their brand saved on the project or a request
 * to create one; and
 * guidance on what to design, from filed requirements, an existing app or the call's audience and
 * screens. Neither is a fact alone, so the start asks for them rather than the action's requires.
 */
function lacking(
  input: typeof Input.infer,
  label: string,
  facts: ReadonlySet<string>,
  values: Readonly<Record<string, unknown>>,
  picked: boolean,
) {
  const missing: string[] = [];
  const guided =
    facts.has("filed:product_requirements") ||
    facts.has("app_exists") ||
    (input.audience !== undefined && input.screens !== undefined);
  if (!guided) missing.push(NO_GUIDANCE);
  const themed =
    picked ||
    input.createTheme === true ||
    BRAND.some((name) => saved(values[name])) ||
    fullTheme(label) !== undefined;
  if (!themed) missing.push(noTheme(label));
  return missing;
}

// A bad token map, or a theme naming no set in it, is refused. Otherwise the mockup starts on the
// plain theme and drifts from the design.
function designChosen(values: Readonly<Record<string, unknown>>) {
  const read = readTokenSet({ sets: values[TOKENS], use: values[THEME] });
  if ("look" in read)
    return {
      notes: read.notes,
      // Comments sent on a scorecard the person then left are saved, but shaped no other set.
      ...(values[THEME] === CUSTOM_SET && {
        answers: lookAnswers(values[SLIDERS], values[OVERRIDES]),
      }),
    };
  if (read.reason === "no sets") return undefined;
  if ("summary" in read) throw new StartRefusal(malformedTokens(read.summary));
  throw new StartRefusal(malformedTokens(`${THEME} names no saved set`));
}

// One designer for the call's concept, from whatever documents the project has filed, once the call
// has a theme and guidance and the project says what screens it is for.
export default defineStarter(
  type({ "+": "reject", workflow: "'designer'" }),
  Input,
  async ({ workflow }, input, project, skills) => {
    const stored = await project.values([
      ...actions.mockup.reads,
      TOKENS,
      THEME,
      SLIDERS,
      OVERRIDES,
      FORM_FACTOR,
      WRITTEN_FORM_FACTORS,
    ]);
    const { facts, artifacts } = await project.state();
    const designed = artifacts?.some(({ kind }) => isDesignFolder(kind));
    const given = formFactorValues(
      input.formFactors,
      stored,
      designed === true,
    );
    if (typeof given === "string")
      throw new StartRefusal(`No designer was started: ${given}`);
    const values = { ...stored, ...given.save };
    const [concept] = input.concepts;
    if (concept === undefined)
      throw new StartRefusal("No designer was started.");
    const formFactors = projectFormFactors(values, BUILT_IN);
    if (typeof formFactors === "string")
      throw new StartRefusal(`No designer was started: ${formFactors}`);
    const chosen = designChosen(values);
    const missing = lacking(
      input,
      concept.label,
      facts,
      values,
      chosen !== undefined,
    );
    if (!values[FORM_FACTOR]) missing.push(NO_FORM_FACTORS);
    if (missing.length > 0)
      throw new StartRefusal(
        `No designer was started. ${missing.join("\n\n")}`,
      );
    const working = (await project.working()).filter(
      (run) => run.role === "designer",
    );
    const active = working.find((run) => run.concept === concept.label);
    if (active !== undefined)
      throw new StartRefusal(
        `No designer was started: ${active.runId} is already designing ${JSON.stringify(concept.label)}. Wait for it to report back, or stop it first with builder agents stop ${active.runId}.`,
      );
    const onFile = new Set<string>();
    if (artifacts !== undefined) {
      for (const { kind, title } of artifacts) {
        if (kind === "design_option") onFile.add(title);
      }
    }
    for (const run of working) {
      if (run.concept !== undefined) onFile.add(run.concept);
    }
    if (
      onFile.size > 0 &&
      input.anotherDesign !== true &&
      input.idea !== true &&
      !onFile.has(concept.label)
    )
      throw new StartRefusal(notOnFile(concept.label, [...onFile]));
    const pass = isOneWebPage(formFactors)
      ? undefined
      : formFactorPass(formFactors, {
          label: concept.label,
          filed: (artifacts ?? []).some(
            ({ kind, title }) =>
              kind === "design_option" && title === concept.label,
          ),
          chosen: chosen !== undefined,
          idea: input.idea === true,
        });
    const [outcome] = await project.startConcepts({
      workflow,
      correlation: "designer",
      concepts: [concept],
      assignment: (filed, item) =>
        (filed.startHere(DESIGNER_INPUTS, false) ?? "") +
        skills +
        conceptAssignment(item, input, chosen, pass?.assignment),
      // A call that gives none leaves the project's saved ones as they are.
      keep: () => ({
        ...(input.formFactors?.length ? { values: given.save } : {}),
        formFactors: pass?.formFactors ?? [],
      }),
    });
    if (outcome === undefined)
      throw new StartRefusal("No designer was started.");
    if ("error" in outcome)
      throw new StartRefusal(`No designer was started: ${outcome.error}`);
    return {
      runs: [
        {
          runId: outcome.runId,
          concept: `${pass?.said ?? outcome.concept}${projectIsFor(formFactors, given.adds)}`,
        },
      ],
      notStarted: [],
    };
  },
);
