import { type } from "arktype";
import {
  AppStarter,
  starterValues,
  StartRefusal,
  defineStarter,
  taskMessage,
  type Kept,
  type StarterProject,
  type Working,
} from "@corbits-builder/plugin";
import {
  APP_CHANGE_NOTE,
  CODER_INPUTS,
  IOS_STARTER,
  NO_DOCUMENTS_NOTE,
  STARTER_NAMES,
  STARTERS,
  WORKSPACE_MAP_BULLET,
  WORKSPACE_MAP_NOTE,
} from "./contract.ts";

const CoderStart = type({
  "+": "reject",
  workflow: type.or("'coder'", "'coder-ios'"),
  correlation: "string > 0",
  app: type.or("'new'", "'existing'"),
});
// The build action may also name a starter, which a change does not.
const CoderStartInput = type({
  instruction: "string",
  "[string]": "unknown",
});

// One coder works on the code at a time: the project has one app repository, and a second coder
// would start from the code without the first one's work and overwrite it when it saves. Without
// live, the other coder is still starting, from another execute in the same turn.
function coderBusy(project: StarterProject, live?: Working) {
  let other =
    "Another coder is starting on the project's code from an execute call in this same turn";
  let next = `That call returns its run id. ${project.heldBack("its run id")}`;
  if (live !== undefined) {
    let doing = "still at work on the code";
    if (live.state === "waiting")
      doing =
        "between turns, just started or saving its last files after its report";
    other = `The coder in run ${live.runId} is ${doing}`;
    next = project.heldBack(JSON.stringify(live.runId));
  }
  return new StartRefusal(
    `The coder was not started. ${other}, and one coder works on the code at a time because the project has one repository for it: a second coder would start without that run's work and overwrite it. ${next} Giving each coder its own branch, merged when it finishes, would lift this.`,
  );
}

// The project values a first build saves for the starter it names, or for none.
function startedFrom(name: unknown) {
  if (name === undefined) return starterValues(null);
  const found = STARTER_NAMES.find((each) => each === name);
  if (found === undefined)
    throw new StartRefusal(
      `${String(name)}_not_a_starter: name one of ${STARTER_NAMES.join(", ")}, or none`,
    );
  return starterValues({
    name: found,
    starter: AppStarter.assert(STARTERS[found]),
  });
}

function withWorkspaceMap(startHere: string | undefined): string {
  if (startHere === undefined) return NO_DOCUMENTS_NOTE + WORKSPACE_MAP_NOTE;
  return `${startHere.trimEnd()}\n${WORKSPACE_MAP_BULLET}\n\n`;
}

// A change starts from the code as last saved; a first build's manifest requires that there is
// none. A first build saves the starter it names, or that it names none, as the project's stack
// before the run is assigned; the hub writes that starter's files as the project's first code when
// the coder first asks for push access. A change carries on from what the last coder did, so it
// need not read the whole workspace again. The iOS coder's first build always starts from the iOS
// starter, since it builds on a Mac for the iOS Simulator.
export default defineStarter(
  CoderStart,
  CoderStartInput,
  async ({ workflow, correlation, app }, input, project, skills) => {
    let changeNote = "";
    let keep: (() => Kept) | undefined;
    let starter = input["starter"];
    if (workflow === "coder-ios") starter = IOS_STARTER;
    if (app === "existing") changeNote = APP_CHANGE_NOTE;
    if (app === "new") keep = () => ({ values: startedFrom(starter) });
    const { runId } = await project.startAlone({
      workflow,
      correlation,
      // The filed documents a coder works from and the chosen design; with none, the note that the
      // instruction is the whole assignment.
      assignment: (filed) =>
        withWorkspaceMap(filed.startHere(CODER_INPUTS, true)) +
        skills +
        changeNote +
        taskMessage(input.instruction),
      busy: (other) => coderBusy(project, other),
      keep,
      resume: app === "existing",
    });
    return { runs: [{ runId }], notStarted: [] };
  },
);
