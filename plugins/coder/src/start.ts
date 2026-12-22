import { type } from "arktype";
import {
  AppStarter,
  starterValues,
  StartRefusal,
  defineStarter,
  taskMessage,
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
import { SEVERAL_NOTE, undesigned } from "./designed.ts";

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
    const waits = await undesigned(input["formFactors"], project);
    if (waits !== undefined)
      throw new StartRefusal(
        `coder ${app === "new" ? "build" : "change"} was not started: ${waits}`,
      );
    let changeNote = "";
    let keep: (() => Kept) | undefined;
    if (app === "existing") changeNote = APP_CHANGE_NOTE;
    if (app === "new") {
      if (input["starter"] === "web-app") {
        const { facts } = await project.state();
        if (!facts.has("filed:build_plan")) {
          throw new StartRefusal(
            'coder build with the "web-app" starter requires a filed build_plan so it is seeded at .inputs/build-plan.md. Next: save the build plan with builder files save <path> --kind build_plan, then run builder execute coder build again (or use starter "bare" for a small single-package project).',
          );
        }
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
      assignment: (filed) =>
        withWorkspaceMap(filed.startHere(CODER_INPUTS, true), hasWorkspaceMap) +
        skills +
        changeNote +
        (input["formFactors"] === undefined ? "" : SEVERAL_NOTE) +
        taskMessage(input.instruction),
      keep,
    });
    return { runs: [{ runId }], notStarted: [] };
  },
);
