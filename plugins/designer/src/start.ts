import { type } from "arktype";
import {
  StartRefusal,
  defineStarter,
  type Started,
  type StarterProject,
} from "@corbits-builder/plugin";
import { DesignConcept } from "@corbits-builder/schemas/artifact";
import {
  conceptAssignment,
  DESIGNER_INPUTS,
  designerBusy,
} from "./contract.ts";

// A design concept is one designer's: the hub files that run's design as the concept's option.
const conceptBusy = (project: StarterProject, concept: string, runId: string) =>
  `the ${concept} designer in run ${runId} is still at work, and a concept is one designer's because its design is filed as that concept's option. ${project.heldBack(JSON.stringify(runId))} A new concept label starts alongside it.`;

const nothingStarted = (notStarted: Started["notStarted"]) =>
  new StartRefusal(
    "No designer was started: " +
      notStarted.map(({ reason }) => reason).join(" "),
  );

// With approvals handed over nobody compares concepts: the hub uses the one design filed.
const oneConceptOnly = (count: number) =>
  new StartRefusal(
    `No designer was started: approvals are handed over to Builder, so one design is made and used without asking the person, and this call named ${count} concepts. Call again with one concept.`,
  );

const NO_GUIDANCE =
  "Nothing tells the designer what to design: the project has no filed product requirements and no app, and this call gives no audience and screens. Supply one of these: start writer write-requirements and design once the requirements are filed; or, when the person wants a mockup without requirements, pass audience (who uses it and what for) and screens (each screen and what it is for), asking the person for what the conversation has not said.";

const Input = type({
  instruction: "string",
  lookIdeas: "string",
  concepts: DesignConcept.array(),
  "createTheme?": "true",
  "audience?": "string",
  "screens?": "string[]",
});

/**
 * What a designer cannot start without, each with the ways to supply it: a theme for every concept,
 * from one of the themes, the person's brand saved on the project or a request to create one; and
 * guidance on what to design, from filed requirements, an existing app or the call's audience and
 * screens. Neither is a fact alone, so the start asks for them rather than the action's requires.
 */
async function lacking(input: typeof Input.infer, project: StarterProject) {
  const { facts } = await project.state();
  const guided =
    facts.has("filed:product_requirements") ||
    facts.has("app_exists") ||
    (input.audience !== undefined && input.screens !== undefined);
  return guided ? [] : [NO_GUIDANCE];
}

// One designer for each concept, from whatever documents the project has filed, once the call has a
// theme and guidance. A concept whose designer is still at work is refused at once; the others start.
export default defineStarter(
  type({ "+": "reject", workflow: "'designer'" }),
  Input,
  async ({ workflow }, input, project, skills) => {
    const missing = await lacking(input, project);
    if (missing.length > 0)
      throw new StartRefusal(
        `No designer was started. ${missing.join("\n\n")}`,
      );
    const { concepts } = input;
    if (concepts.length > 1 && !(await project.state()).asksApprovals)
      throw oneConceptOnly(concepts.length);
    const busy = new Map(
      (await project.working()).flatMap((run) =>
        run.role === "designer" && run.concept
          ? [[run.concept, run.runId]]
          : [],
      ),
    );
    const notStarted: Started["notStarted"] = [];
    for (const { label } of concepts) {
      const runId = busy.get(label);
      if (runId)
        notStarted.push({
          concept: label,
          reason: conceptBusy(project, label, runId),
        });
    }
    const free = concepts.filter(({ label }) => !busy.has(label));
    if (free.length === 0) throw nothingStarted(notStarted);
    const started = await project.startConcepts({
      workflow,
      correlation: "designer",
      concepts: free,
      assignment: (filed, concept) =>
        (filed.startHere(DESIGNER_INPUTS, false) ?? "") +
        skills +
        conceptAssignment(concept, input),
      busy: designerBusy,
    });
    const runs: Started["runs"] = [];
    for (const outcome of started) {
      if ("error" in outcome)
        notStarted.push({ concept: outcome.concept, reason: outcome.error });
      else runs.push({ runId: outcome.runId, concept: outcome.concept });
    }
    if (runs.length === 0) throw nothingStarted(notStarted);
    return { runs, notStarted };
  },
);
