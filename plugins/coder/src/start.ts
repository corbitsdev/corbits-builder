import { type } from "arktype";
import {
  AppStarter,
  starterValues,
  StartRefusal,
  defineStarter,
  taskMessage,
  type StarterProject,
  type Working,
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

// One coder works on the code at a time: the project has one app repository, and a second coder
// would start from the code without the first one's work and overwrite it when it saves. Without
// live, the other coder is still starting, from another execute in the same turn.
function coderBusy(project: StarterProject, live?: Working) {
  let other: string;
  let next: string;
  if (live === undefined) {
    other =
      "Another coder is starting on the project's code from an execute call in this same turn";
    next = `That call returns its run id. ${project.heldBack("its run id")}`;
  } else {
    let status = "still at work on the code";
    if (live.state === "waiting") {
      status =
        "between turns, just started or saving its last files after its report";
    }
    other = `The coder in run ${live.runId} is ${status}`;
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
// the coder first asks for push access. A change carries on from what the last coder learned of the
// code, unless it asks for a fresh start.
export default defineStarter(
  type({
    "+": "reject",
    workflow: "'coder'",
    correlation: "string > 0",
    app: "'new' | 'existing'",
  }),
  // Build accepts starter and change accepts fresh; catalog checks every named field against all actions.
  type({ instruction: "string", "[string]": "unknown" }),
  async ({ correlation, app }, input, project, skills) => {
    let changeNote = "";
    if (app === "existing") changeNote = APP_CHANGE_NOTE;
    let keep: (() => { values: ReturnType<typeof starterValues> }) | undefined;
    if (app === "new") keep = () => ({ values: startedFrom(input["starter"]) });
    const { runId } = await project.startAlone({
      workflow: "coder",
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
      resume: app === "existing" && input["fresh"] !== true,
    });
    return { runs: [{ runId }], notStarted: [] };
  },
);
