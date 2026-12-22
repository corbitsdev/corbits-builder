import { type } from "arktype";
import {
  StartRefusal,
  defineStarter,
  savedIn,
  type Concept,
  type Filed,
  type FiledArtifact,
  type Started,
  type StarterProject,
  type Working,
} from "@corbits-builder/plugin";
import { DesignConcept } from "@corbits-builder/schemas/artifact";
import {
  bareTitle,
  FORM_FACTOR,
  formFactorKey,
  formFactorsText,
  formFactorText,
  type NamedFormFactor,
} from "@corbits-builder/schemas/form-factor";
import { readTokenSet } from "@corbits-builder/schemas/theme-tokens";
import plugin from "../plugin.ts";
import { conceptAssignment, DESIGNER_INPUTS, fullTheme } from "./contract.ts";
import {
  NO_FORM_FACTOR,
  OWN_FORM_FACTORS,
  readFormFactors,
  type FormFactor,
  type NoFormFactor,
} from "./form-factors.ts";
import { lookAnswers } from "./look-answers.ts";
import { fieldsText, pickFormFactor } from "./pick-form-factor.ts";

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

const namesFormFactor = ({ formFactor, platform }: NamedFormFactor) =>
  formFactor !== undefined || platform !== undefined;

/**
 * The form factor this call's design is for: the one the call names, or the project's only one.
 * Undefined when the project has several and the call names none, which is a design for each.
 */
function designFor(
  named: NamedFormFactor,
  wanted: readonly FormFactor[],
): FormFactor | undefined {
  if (!namesFormFactor(named) && wanted.length > 1) return undefined;
  const picked = pickFormFactor(wanted, named);
  if ("problem" in picked)
    throw new StartRefusal(`No designer was started: ${picked.problem}`);
  return picked.choice;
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
  "platform?": "string",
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

/**
 * The form factors the project is for, or undefined for a project that saved none and whose call
 * names none, which gets a web design as it did before there were form factors.
 */
function wantedFormFactors(
  values: Readonly<Record<string, unknown>>,
  named: NamedFormFactor,
  whenNone: NoFormFactor,
): readonly FormFactor[] | undefined {
  if (
    whenNone === "as main" &&
    !savedIn(values)(FORM_FACTOR) &&
    !namesFormFactor(named)
  )
    return undefined;
  const settled = readFormFactors(values);
  if ("problem" in settled)
    throw new StartRefusal(`No designer was started. ${settled.problem}`);
  return settled.formFactors;
}

const alreadyDesigning = (runId: string, label: string) =>
  `No designer was started: ${runId} is already designing ${JSON.stringify(label)}. Wait for it to report back, or stop it first with builder agents stop ${runId}.`;

/** Whether the call makes a look to compare with those on file, rather than one of them. */
const compares = (input: typeof Input.infer) =>
  input.idea === true || input.anotherDesign === true;

/**
 * Whether a form factor still lacks the design a call asks for. An idea is no full design, so the
 * picked one's call makes a full design of it for each.
 */
function lacksDesign(
  input: typeof Input.infer,
  label: string,
  key: string,
  artifacts: readonly FiledArtifact[],
) {
  const made = artifacts.filter(({ formFactors }) =>
    formFactors?.includes(key),
  );
  const options = made.filter(({ kind }) => kind === "design_option");
  if (options.length === 0 && !compares(input))
    return !made.some(({ kind }) => kind === "design");
  return !options.some(
    (option) =>
      (input.idea === true || option.idea !== true) &&
      (!compares(input) ||
        bareTitle(option.title, option.formFactors ?? []) === label),
  );
}

/** A designer for each of the project's form factors that has no design yet, from one call. */
async function startEach(
  project: StarterProject,
  call: {
    workflow: string;
    input: typeof Input.infer;
    concept: Concept;
    wanted: readonly FormFactor[];
    artifacts: readonly FiledArtifact[];
    working: readonly Working[];
    assignment: (filed: Filed, concept: Concept) => string;
  },
): Promise<Started> {
  const { workflow, input, concept, wanted, artifacts, working } = call;
  const { label } = concept;
  const lacks = wanted.filter((choice) =>
    lacksDesign(input, label, formFactorKey(choice), artifacts),
  );
  const designing = (choice: FormFactor) =>
    working.find(
      (run) =>
        (run.formFactors === undefined ||
          run.formFactors.includes(formFactorKey(choice))) &&
        (!compares(input) || run.concept === label),
    );
  const toStart = lacks.filter((choice) => designing(choice) === undefined);
  if (toStart.length === 0) {
    const [active] = lacks.flatMap((choice) => designing(choice) ?? []);
    throw new StartRefusal(
      active === undefined
        ? `No designer was started: ${formFactorsText(wanted)} each have a design. To change one, run this again for it alone, adding ${fieldsText(wanted, wanted)} to the input.`
        : alreadyDesigning(active.runId, active.concept ?? label),
    );
  }
  const outcomes = await project.startTogether({
    workflow,
    concepts: toStart.map((choice) => ({
      ...concept,
      formFactors: [formFactorKey(choice)],
      ...(input.idea === true ? { idea: true } : {}),
    })),
    assignment: call.assignment,
    again: `builder execute designer mockup --input '${JSON.stringify(input).replaceAll("'", "'\\''")}'`,
    next:
      input.idea === true
        ? "show the person: builder execute designer choose compares ideas side by side, and builder execute designer review shows one."
        : "open one review of every design that waits: builder execute designer review.",
  });
  const runs: Started["runs"] = [];
  const notStarted: Started["notStarted"] = [];
  const lines = [
    "Builder files each design when it is done, and tells you once, when none is left at work. Until then there is nothing to save and no review to open.",
  ];
  for (const [index, choice] of toStart.entries()) {
    const outcome = outcomes[index];
    if (outcome === undefined) continue;
    const name = `${label} for ${formFactorText(formFactorKey(choice))}`;
    if ("runId" in outcome) runs.push({ runId: outcome.runId, concept: name });
    else if ("error" in outcome)
      notStarted.push({ concept: name, reason: outcome.error });
    else lines.push(`Waiting: ${name}: ${outcome.waiting}.`);
  }
  if (notStarted.length === outcomes.length)
    throw new StartRefusal(
      `No designer was started.\n${notStarted.map(({ concept: name, reason }) => `${name}: ${reason}`).join("\n")}`,
    );
  const left = wanted.filter((choice) => !toStart.includes(choice));
  if (left.length > 0)
    lines.push(
      `Left as they are, designed or being designed already: ${formFactorsText(left)}.`,
    );
  return { runs, notStarted, note: lines.join("\n") };
}

// One designer for the call's concept, or one for each form factor when the project has several, from
// whatever documents the project has filed, once the call has a theme and guidance.
export const designerStart = (whenNone: NoFormFactor) =>
  defineStarter(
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
      const { facts, artifacts = [] } = await project.state();
      const [named] = input.concepts;
      if (named === undefined)
        throw new StartRefusal("No designer was started.");
      const chosen = designChosen(values);
      const wanted = wantedFormFactors(values, input, whenNone);
      // The design's name on file may end with its form factor, which is not part of its label.
      const concept = {
        ...named,
        label: (wanted ?? []).reduce(
          (label, each) => bareTitle(label, [formFactorKey(each)]),
          named.label,
        ),
      };
      const options = artifacts
        .filter(({ kind }) => kind === "design_option")
        .map(({ title, formFactors = [] }) => ({
          label: bareTitle(title, formFactors),
          formFactors,
        }));
      const own = wanted && designFor(input, wanted);
      const key = own && formFactorKey(own);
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
        key === undefined ||
        formFactors === undefined ||
        formFactors.includes(key);
      const working = (await project.working()).filter(
        (run) => run.role === "designer" && sameWork(run.formFactors),
      );
      const onFile = new Set(
        options
          .filter(({ formFactors }) => sameWork(formFactors))
          .map(({ label }) => label),
      );
      for (const run of working) {
        if (run.concept !== undefined) onFile.add(run.concept);
      }
      if (onFile.size > 0 && !compares(input) && !onFile.has(concept.label))
        throw new StartRefusal(notOnFile(concept.label, [...onFile]));
      const assignment = (filed: Filed, item: Concept) => {
        const formFactor = wanted?.find((each) =>
          item.formFactors?.includes(formFactorKey(each)),
        );
        return (
          (filed.startHere(DESIGNER_INPUTS, false) ?? "") +
          skills +
          conceptAssignment(
            item,
            input,
            chosen,
            formFactor &&
              wanted && {
                formFactor,
                others: wanted.filter((each) => each !== formFactor),
              },
          )
        );
      };
      if (wanted !== undefined && key === undefined)
        return startEach(project, {
          workflow,
          input,
          concept,
          wanted,
          artifacts,
          working,
          assignment,
        });
      const active = working.find((run) => run.concept === concept.label);
      if (active !== undefined)
        throw new StartRefusal(alreadyDesigning(active.runId, concept.label));
      const [outcome] = await project.startConcepts({
        workflow,
        correlation: "designer",
        concepts: [
          key === undefined
            ? concept
            : {
                ...concept,
                formFactors: [key],
                ...(input.idea === true && wanted && wanted.length > 1
                  ? { idea: true as const }
                  : {}),
              },
        ],
        assignment,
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

export default designerStart(NO_FORM_FACTOR);
