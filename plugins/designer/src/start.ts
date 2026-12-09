import { type } from "arktype";
import {
  StartRefusal,
  defineStarter,
  type Started,
  type StarterProject,
} from "@corbits-builder/plugin";
import { DesignConcept } from "@corbits-builder/schemas/artifact";
import {
  listTokenSets,
  readTokenSet,
} from "@corbits-builder/schemas/theme-tokens";
import manifest from "../package.json";
import {
  conceptAssignment,
  DESIGNER_INPUTS,
  designerBusy,
  fullTheme,
} from "./contract.ts";
import { quickDesignById } from "./design-application/quick-designs.ts";

const { design, actions } = manifest.builder;

// The hub writes the set in use into a mockup's stylesheet. The mockup does not read these, so the
// run's values block stays free of the sample page and the raw token files; the start reads them to
// refuse a first design without them and a set the hub's seed would silently skip.
const SAMPLE = "design.sample-html";
const THEME = "design.theme";
const TOKENS = "design.tokens";

// The person's layout answers shape a mockup's screens, not its look, so they leave a theme needed.
const LAYOUT_PREFIX = "layout.";

// The project values that carry the person's brand: the ones a mockup's run is given besides layout.
const BRAND = actions.mockup.reads.filter(
  (name) => !name.startsWith(LAYOUT_PREFIX),
);

const malformedTokens = (reason: string) =>
  `No designer was started. The project's ${TOKENS} and ${THEME} are not a set of design tokens with the one in use (${reason}), so the design the person chose cannot go into the mockup's stylesheet. Have the person choose their design again with designer design-application.`;

// A design concept is one designer's: the hub files that run's design as the concept's option.
const conceptBusy = (project: StarterProject, concept: string, runId: string) =>
  `the ${concept} designer in run ${runId} is still at work, and a concept is one designer's because its design is filed as that concept's option. ${project.heldBack(JSON.stringify(runId))} A new concept label starts alongside it.`;

const nothingStarted = (notStarted: Started["notStarted"]) =>
  new StartRefusal(
    "No designer was started: " +
      notStarted.map(({ reason }) => reason).join(" "),
  );

const NO_GUIDANCE =
  "Nothing tells the designer what to design: the project has no filed product requirements and no app, and this call gives no audience and screens. Supply one of these: start writer write-requirements and design once the requirements are filed; or, when the person wants a mockup without requirements, pass audience (who uses it and what for) and screens (each screen and what it is for), asking the person for what the conversation has not said.";

const NO_SAMPLE =
  "The project has no sample page of the person's app, and its first design draws on one. Start designer draft-sample, and start this design once the sample page is saved.";

const NO_DESIGN =
  "The person has not chosen how their app looks. Once the sample page is saved, open designer design-application for them to choose. Start this design once they have.";

const noTheme = (labels: readonly string[]) =>
  `No theme for ${labels.join(", ")}: a designer starts only from a full theme, and none of the designer's themes has that label, the project has none of the person's brand guidelines, fonts or colors saved, and this call does not set createTheme. Supply one of these: use one of the themes by its exact label (${design.looks.map(({ label }) => label).join(", ")}); save the person's brand on the project first, such as with designer pick-fonts or pick-colours; or, when the person asked for a look of their own, call again with createTheme: true.`;

const saved = (value: unknown) =>
  value !== null && value !== undefined && value !== "";

const Input = type({
  instruction: "string",
  lookIdeas: "string",
  concepts: DesignConcept.array().exactlyLength(1),
  "createTheme?": "true",
  "audience?": "string",
  "screens?": "string[]",
});

/**
 * What a designer cannot start without, each with the ways to supply it: a theme for the concept,
 * from one of the themes, the design the person chose, their brand saved on the project or a request
 * to create one; and
 * guidance on what to design, from filed requirements, an existing app or the call's audience and
 * screens; and for a new app's first design, the sample page and the design the person chose. None
 * is a fact alone, so the start asks for them rather than the action's requires.
 */
async function lacking(
  input: typeof Input.infer,
  project: StarterProject,
  values: Readonly<Record<string, unknown>>,
  chosen: string | undefined,
) {
  const { facts } = await project.state();
  const guided =
    facts.has("filed:product_requirements") ||
    facts.has("app_exists") ||
    (input.audience !== undefined && input.screens !== undefined);
  const branded =
    chosen !== undefined ||
    input.createTheme === true ||
    BRAND.some((name) => saved(values[name]));
  const unthemed = branded
    ? []
    : input.concepts
        .filter(({ label }) => fullTheme(label) === undefined)
        .map(({ label }) => label);
  return [
    ...(guided ? [] : [NO_GUIDANCE]),
    ...(unthemed.length === 0 ? [] : [noTheme(unthemed)]),
    ...firstDesignLacking(input, facts, values),
  ];
}

// A new app's first design draws on the person's sample page in the design they chose, so it waits
// for both, unless it names a full theme, whose own files give the mockup its whole look, or asks
// the designer to create the theme. A later pass continues an earlier draft and a change to an app
// designs from the app, so neither waits.
function firstDesignLacking(
  { concepts, createTheme }: typeof Input.infer,
  facts: ReadonlySet<string>,
  values: Readonly<Record<string, unknown>>,
) {
  if (facts.has("filed:design_option") || facts.has("app_exists")) return [];
  if (createTheme === true) return [];
  if (concepts.every(({ label }) => fullTheme(label) !== undefined)) return [];
  const missing: string[] = [];
  if (!saved(values[SAMPLE])) missing.push(NO_SAMPLE);
  const read = readTokenSet({ sets: values[TOKENS], use: values[THEME] });
  if ("reason" in read && read.reason === "no sets") missing.push(NO_DESIGN);
  return missing;
}

// The set a person composed is named by its description, as the design application words it.
function composedName(sets: unknown, id: string) {
  const description = listTokenSets(sets)?.find(
    (set) => set.id === id,
  )?.description;
  if (description === undefined)
    throw new Error(`The saved set ${id} has no description`);
  return description.replace(/\.$/, "");
}

// The name of the design the person chose, which the hub then writes into the mockup's stylesheet:
// a quick design's own, else the one for a set they composed. A saved value that is no map of token
// files, or a theme naming no set in it, is refused, since the mockup would otherwise start on the
// plain theme and drift from the design. None saved is no choice.
function designChosen(values: Readonly<Record<string, unknown>>) {
  const read = readTokenSet({ sets: values[TOKENS], use: values[THEME] });
  if ("look" in read) {
    const quick = quickDesignById(read.id);
    if (quick === undefined) return composedName(values[TOKENS], read.id);
    return quick.name;
  }
  if (read.reason === "no sets") return undefined;
  if ("summary" in read) throw new StartRefusal(malformedTokens(read.summary));
  throw new StartRefusal(malformedTokens(`${THEME} names no saved set`));
}

// The person sees a concept by its label, so once they chose a design the concept is named for it;
// its look then comes from that design rather than from the theme the call named.
function namedFor(
  concepts: typeof Input.infer.concepts,
  chosen: string | undefined,
) {
  if (chosen === undefined) return concepts;
  return concepts.map(({ direction }) => ({ label: chosen, direction }));
}

// One designer for the call's concept, from whatever documents the project has filed, once the call
// has a theme and guidance. A concept whose designer is still at work is refused at once.
export default defineStarter(
  type({ "+": "reject", workflow: "'designer'" }),
  Input,
  async ({ workflow }, input, project, skills) => {
    const values = await project.values([
      ...actions.mockup.reads,
      SAMPLE,
      TOKENS,
      THEME,
    ]);
    const chosen = designChosen(values);
    const concepts = namedFor(input.concepts, chosen);
    const missing = await lacking(
      { ...input, concepts },
      project,
      values,
      chosen,
    );
    if (missing.length > 0)
      throw new StartRefusal(
        `No designer was started. ${missing.join("\n\n")}`,
      );
    const busy = new Map(
      (await project.working()).flatMap((run) =>
        run.role === "designer" && run.concept
          ? [[run.concept, run.runId]]
          : [],
      ),
    );
    for (const { label } of concepts) {
      const runId = busy.get(label);
      if (runId)
        throw nothingStarted([
          { concept: label, reason: conceptBusy(project, label, runId) },
        ]);
    }
    const started = await project.startConcepts({
      workflow,
      correlation: "designer",
      concepts,
      assignment: (filed, concept) =>
        (filed.startHere(DESIGNER_INPUTS, false) ?? "") +
        skills +
        conceptAssignment(concept, input, chosen !== undefined),
      busy: designerBusy,
    });
    const runs: Started["runs"] = [];
    const notStarted: Started["notStarted"] = [];
    for (const outcome of started) {
      if ("error" in outcome)
        notStarted.push({ concept: outcome.concept, reason: outcome.error });
      else runs.push({ runId: outcome.runId, concept: outcome.concept });
    }
    if (runs.length === 0) throw nothingStarted(notStarted);
    return { runs, notStarted };
  },
);
