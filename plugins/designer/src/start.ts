import { type } from "arktype";
import { StartRefusal, defineStarter } from "@corbits-builder/plugin";
import { DesignConcept } from "@corbits-builder/schemas/artifact";
import { readTokenSet } from "@corbits-builder/schemas/theme-tokens";
import plugin from "../plugin.ts";
import { conceptAssignment, DESIGNER_INPUTS, fullTheme } from "./contract.ts";
import {
  FORM_FACTOR,
  OWN_FORM_FACTORS,
  readFormFactors,
} from "./form-factors.ts";
import { lookAnswers } from "./look-answers.ts";

const { design, actions } = plugin;

// The inputs module writes the set in use into the design's tokens.css. The start reads them to
// refuse a set it could not write.
const THEME = "design.theme";
const TOKENS = "design.tokens";

// The guided path saves these only beside its set of tokens, which the mockup's look comes from.
const SLIDERS = "design.sliders";
const OVERRIDES = "design.overrides";

// The person's layout answers shape a mockup's screens, not its look, so they leave a theme needed.
const LAYOUT_PREFIX = "layout.";

// The project values that carry the person's brand.
const BRAND = actions.mockup.reads.filter(
  (name) => name !== FORM_FACTOR && !name.startsWith(LAYOUT_PREFIX),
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

type OnFile = { label: string; formFactors: readonly string[] };

const listOf = (names: readonly string[]) => names.join(" and ");

/**
 * The form factors this call's design is for: the one the call names, or undefined for all of a
 * project that has just one. A design made for several before each got its own stays whole, so its
 * label alone changes it.
 */
function designFor(
  named: string | undefined,
  label: string,
  wanted: readonly string[],
  options: readonly OnFile[],
): readonly string[] | undefined {
  const names = `"formFactor": ${wanted.map((is) => JSON.stringify(is)).join(" or ")}`;
  if (named !== undefined && !wanted.includes(named))
    throw new StartRefusal(
      `No designer was started: ${named} is not one of the project's form factors, ${listOf(wanted)}. Name one of them, ${names}, or add ${named} to the project value ${FORM_FACTOR} first.`,
    );
  if (wanted.length === 1) return undefined;
  const whole = options.find(
    (option) =>
      option.label === label &&
      option.formFactors.filter((is) => wanted.includes(is)).length > 1,
  );
  if (
    whole !== undefined &&
    (named === undefined || whole.formFactors.includes(named))
  )
    return whole.formFactors;
  if (named === undefined)
    throw new StartRefusal(
      `No designer was started: the project is for ${listOf(wanted)}, and each gets a design of its own that the person reviews and approves on its own. Run builder execute designer mockup once for each, adding ${names} to the input.`,
    );
  return [named];
}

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
  "formFactor?": "string",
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
// has a theme and guidance.
export default defineStarter(
  type({ "+": "reject", workflow: "'designer'" }),
  Input,
  async ({ workflow }, input, project, skills) => {
    const values = await project.values([
      ...actions.mockup.reads,
      OWN_FORM_FACTORS,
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
    const settled = readFormFactors(values);
    if ("problem" in settled)
      throw new StartRefusal(`No designer was started. ${settled.problem}`);
    const wanted = [...new Set(settled.formFactors.map(({ is }) => is))];
    const options = (artifacts ?? [])
      .filter(({ kind }) => kind === "design_option")
      .map(({ title, formFactors = [] }) => ({ label: title, formFactors }));
    const own = designFor(input.formFactor, concept.label, wanted, options);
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
    // Another form factor's designs are other work: they neither hold this one back nor compare with it.
    const sameWork = (formFactors: readonly string[] | undefined) =>
      own === undefined ||
      formFactors === undefined ||
      formFactors.some((is) => own.includes(is));
    const working = (await project.working()).filter(
      (run) => run.role === "designer" && sameWork(run.formFactors),
    );
    const active = working.find((run) => run.concept === concept.label);
    if (active !== undefined)
      throw new StartRefusal(
        `No designer was started: ${active.runId} is already designing ${JSON.stringify(concept.label)}. Wait for it to report back, or stop it first with builder agents stop ${active.runId}.`,
      );
    const onFile = new Set(
      options
        .filter(({ formFactors }) => sameWork(formFactors))
        .map(({ label }) => label),
    );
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
    const [outcome] = await project.startConcepts({
      workflow,
      correlation: "designer",
      concepts: [
        { ...concept, ...(own === undefined ? {} : { formFactors: own }) },
      ],
      assignment: (filed, item) =>
        (filed.startHere(DESIGNER_INPUTS, false) ?? "") +
        skills +
        conceptAssignment(
          item,
          input,
          chosen,
          settled.formFactors.filter(({ is }) => own?.includes(is) ?? true),
          wanted.filter((is) => own?.includes(is) === false),
        ),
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
