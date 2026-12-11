import { type } from "arktype";
import {
  StartRefusal,
  defineStarter,
  type StarterProject,
} from "@corbits-builder/plugin";
import { DesignConcept } from "@corbits-builder/schemas/artifact";
import { readTokenSet } from "@corbits-builder/schemas/theme-tokens";
import manifest from "../package.json";
import {
  conceptAssignment,
  DESIGNER_INPUTS,
  designerBusy,
  fullTheme,
} from "./contract.ts";
import { lookAnswers } from "./look-answers.ts";

const { design, actions } = manifest.builder;

// The hub writes the set in use into a mockup's stylesheet, so the mockup run does not read these.
// The start reads them to refuse a set the hub's seed would skip.
const THEME = "design.theme";
const TOKENS = "design.tokens";

// The guided path saves these only beside its set of tokens, which the mockup's look comes from.
const SLIDERS = "design.sliders";
const OVERRIDES = "design.overrides";

// The person's layout answers shape a mockup's screens, not its look, so they leave a theme needed.
const LAYOUT_PREFIX = "layout.";

// The project values that carry the person's brand.
const BRAND = actions.mockup.reads.filter(
  (name) => !name.startsWith(LAYOUT_PREFIX),
);

const malformedTokens = (reason: string) =>
  `No designer was started. The project's ${TOKENS} and ${THEME} are not a set of design tokens with the one in use (${reason}), so the design the person chose cannot go into the mockup's stylesheet. Have the person choose their design again with designer design-application.`;

// A design concept is one designer's: the hub files that run's design as the concept's option.
const conceptBusy = (project: StarterProject, concept: string, runId: string) =>
  `the ${concept} designer in run ${runId} is still at work, and a concept is one designer's because its design is filed as that concept's option. ${project.heldBack(JSON.stringify(runId))} A new concept label starts alongside it.`;

const NO_GUIDANCE =
  "Nothing tells the designer what to design: the project has no filed product requirements and no app, and this call gives no audience and screens. Supply one of these: start writer write-requirements and design once the requirements are filed; or, when the person wants a mockup without requirements, pass audience (who uses it and what for) and screens (each screen and what it is for), asking the person for what the conversation has not said.";

const noTheme = (label: string) =>
  `No theme for ${label}: a designer starts only from a full theme, and none of the designer's themes has that label, the project has none of the person's brand guidelines, fonts or colors saved, and this call does not set createTheme. Supply one of these: use one of the themes by its exact label (${design.looks.map(({ label }) => label).join(", ")}); save the person's brand on the project first, such as with designer pick-fonts or pick-colours; or, when the person asked for a look of their own, call again with createTheme: true.`;

// A label that is none of the filed designs starts a second design the person must compare with
// them, so it starts only when the call says the person asked for one.
const notOnFile = (label: string, onFile: readonly string[]) =>
  `No designer was started: ${JSON.stringify(label)} is not a design on file, and the project has ${onFile.map((name) => JSON.stringify(name)).join(", ")}. To change a design on file, call again with its name as the concept's label. To start another design to compare, only when the person asked for one, call again with anotherDesign: true.`;

const saved = (value: unknown) =>
  value !== null && value !== undefined && value !== "";

const Input = type({
  instruction: "string",
  lookIdeas: "string",
  concepts: DesignConcept.array().exactlyLength(1),
  "createTheme?": "true",
  "anotherDesign?": "true",
  "audience?": "string",
  "screens?": "string[]",
});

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
      answers: lookAnswers(values[SLIDERS], values[OVERRIDES]),
    };
  if (read.reason === "no sets") return undefined;
  if ("summary" in read) throw new StartRefusal(malformedTokens(read.summary));
  throw new StartRefusal(malformedTokens(`${THEME} names no saved set`));
}

// One designer for the call's concept, from whatever documents the project has filed, once the call
// has a theme and guidance. A concept whose designer is still at work is refused at once.
export default defineStarter(
  type({ "+": "reject", workflow: "'designer'" }),
  Input,
  async ({ workflow }, input, project, skills) => {
    const values = await project.values([
      ...actions.mockup.reads,
      TOKENS,
      THEME,
      SLIDERS,
      OVERRIDES,
    ]);
    const { facts, artifacts } = await project.state();
    const [concept] = input.concepts;
    if (concept === undefined)
      throw new StartRefusal("No designer was started.");
    const chosen = designChosen(values);
    const missing = lacking(
      input,
      concept.label,
      facts,
      values,
      chosen !== undefined,
    );
    if (missing.length > 0)
      throw new StartRefusal(
        `No designer was started. ${missing.join("\n\n")}`,
      );
    const working = (await project.working()).filter(
      (run) => run.role === "designer",
    );
    const busy = working.find((run) => run.concept === concept.label);
    if (busy !== undefined)
      throw new StartRefusal(
        `No designer was started: ${conceptBusy(project, concept.label, busy.runId)}`,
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
      !onFile.has(concept.label)
    )
      throw new StartRefusal(notOnFile(concept.label, [...onFile]));
    const [outcome] = await project.startConcepts({
      workflow,
      correlation: "designer",
      concepts: [concept],
      assignment: (filed, item) =>
        (filed.startHere(DESIGNER_INPUTS, false) ?? "") +
        skills +
        conceptAssignment(item, input, chosen),
      busy: designerBusy,
    });
    if (outcome === undefined)
      throw new StartRefusal("No designer was started.");
    if ("error" in outcome)
      throw new StartRefusal(`No designer was started: ${outcome.error}`);
    return {
      runs: [{ runId: outcome.runId, concept: outcome.concept }],
      notStarted: [],
    };
  },
);
