import { type } from "arktype";
import {
  AppStarter,
  formFactorText,
  starterValues,
  StartRefusal,
  defineStarter,
  taskMessage,
  type HeldAndLacking,
  type Filed,
  type Kept,
} from "@corbits-builder/plugin";
import {
  APP_CHANGE_NOTE,
  CODER_INPUTS,
  NO_DOCUMENTS_NOTE,
  STARTER_NAMES,
  STARTERS,
  WORKSPACE_MAP_BULLET,
  WORKSPACE_MAP_NOTE,
} from "./contract.ts";

const CoderStart = type({
  "+": "reject",
  workflow: "'coder'",
  correlation: "string > 0",
  app: type.or("'new'", "'existing'"),
});
// The build action may also name a starter, which a change does not.
const CoderStartInput = type({
  instruction: "string",
  "[string]": "unknown",
});

/**
 * A coder's opening: startHere names the filed documents and the design in the host's own words,
 * with a line for each form factor the approved design holds; note says which form factors await
 * their design. A design that holds none of the project's form factors is not one to follow.
 */
function openingOf(filed: Filed, formFactors: HeldAndLacking | undefined) {
  const startHere = filed.startHere(
    CODER_INPUTS,
    formFactors?.held.length !== 0,
  );
  if (formFactors === undefined) return { startHere, note: "" };
  const { held, lacking } = formFactors;
  const waiting = lacking.map(formFactorText).join("; ");
  const design = filed.versions.get("design");
  if (startHere === undefined || design === undefined || held.length === 0)
    return {
      startHere,
      note: `The project is for ${waiting} and has no approved design for it.${design ? " The design in .builder/ is not for it." : ""}\n\n`,
    };
  const approved = `design "${filed.document(design).title}" version ${String(design.version)}`;
  const lines = held.map(
    (factor) =>
      `  - ${formFactorText(factor)}, in ${approved}: .builder/${factor.folder}index.html is the mockup of its screens.`,
  );
  return {
    startHere: `${[startHere.trimEnd(), ...lines].join("\n")}\n\n`,
    note:
      lacking.length === 0
        ? ""
        : `Do not build what the project is also for but has no approved design yet: ${waiting}.\n\n`,
  };
}

// The project values a first build saves for the starter it names, or for none.
function startedFrom(name: unknown) {
  if (name === undefined) return starterValues(null);
  const found = STARTER_NAMES.find((each) => each === name);
  if (found === undefined) {
    const label = typeof name === "string" ? name : JSON.stringify(name);
    throw new StartRefusal(
      `${label}_not_a_starter: name one of ${STARTER_NAMES.join(", ")}, or none`,
    );
  }
  return starterValues({
    name: found,
    starter: AppStarter.assert(STARTERS[found]),
  });
}

function withWorkspaceMap(
  startHere: string | undefined,
  hasWorkspaceMap: boolean,
): string {
  if (startHere === undefined) {
    return hasWorkspaceMap
      ? NO_DOCUMENTS_NOTE + WORKSPACE_MAP_NOTE
      : NO_DOCUMENTS_NOTE;
  }
  if (!hasWorkspaceMap) return startHere;
  return `${startHere.trimEnd()}\n${WORKSPACE_MAP_BULLET}\n\n`;
}

// A change starts from the code as it is; a first build's manifest requires that there is none. A
// first build saves the starter it names, or that it names none, as the project's stack before the
// agent is assigned, and the host writes that starter's files as the project's first code.
export default defineStarter(
  CoderStart,
  CoderStartInput,
  async ({ correlation, app }, input, project, skills) => {
    let changeNote = "";
    let keep: (() => Kept) | undefined;
    const { facts, formFactors } = await project.state();
    if (app === "existing") changeNote = APP_CHANGE_NOTE;
    if (app === "new") {
      if (input["starter"] === "web-app" && !facts.has("filed:build_plan")) {
        throw new StartRefusal(
          'coder build with the "web-app" starter requires a filed build_plan so it is seeded at .inputs/build-plan.md. Next: save the build plan with builder files save <path> --kind build_plan, then run builder execute coder build again (or use starter "bare" for a small single-package project).',
        );
      }
      keep = () => ({ values: startedFrom(input["starter"]) });
    }
    const hasWorkspaceMap =
      app === "existing" || input["starter"] !== undefined;
    const { runId } = await project.deploy({
      workflow: "coder",
      correlation,
      // The filed documents a coder works from and the chosen design; with none, the note that the
      // instruction is the whole assignment.
      assignment: (filed) => {
        const { startHere, note } = openingOf(filed, formFactors);
        return (
          withWorkspaceMap(startHere, hasWorkspaceMap) +
          note +
          skills +
          changeNote +
          taskMessage(input.instruction)
        );
      },
      keep,
    });
    return { runs: [{ runId }], notStarted: [] };
  },
);
