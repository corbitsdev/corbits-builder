import { type } from "arktype";

// A check's verdict is read once from its whole output and kept in the result's detail, which
// history trimming leaves alone: a trimmed result loses the "check passed" line the model read.
// designChosen: the filed design option was chosen as the design by Builder, without the person.
const CheckDetail = type({
  checkPassed: "boolean",
  "filed?": "boolean",
  "designChosen?": "boolean",
});
export type CheckDetail = typeof CheckDetail.infer;

/** The detail a check tool records, or undefined for any other result. */
export function readCheckDetail(detail: unknown): CheckDetail | undefined {
  const parsed = CheckDetail(detail);
  if (parsed instanceof type.errors) return undefined;
  return parsed;
}

// A tool whose hub call was refused because the run's authority or grants are gone tags its result
// with this, so the director lets the agent's reply out rather than hold it: its job has ended, and
// holding only repeats the refusal.
const AccessRefused = type({ accessRefused: "true" });
export const ACCESS_REFUSED_DETAIL = { accessRefused: true } as const;

/** Whether a tool result's detail says the call was refused for access. */
export const accessRefused = (detail: unknown) =>
  !(AccessRefused(detail) instanceof type.errors);

// The director's own call: the hub runs the checks a finished reply waits on against the app as
// saved, once the workspace's last version reached it. The model is never offered it.
export const DONE_CHECKS_TOOL = "run_done_checks";

// A call the director made itself, beside the model's, such as the done checks: agent-runtime
// records it as a module decision of this name, and run-control shows it as that call and its
// result, so the run's activity lists it as a model's call would be.
export const DIRECTOR_CALLED = "called";

export const DirectorCall = type({
  call: {
    id: "string",
    name: "string",
    arguments: "Record<string, unknown>",
  },
  result: { content: "string", "detail?": "unknown" },
});
export type DirectorCall = typeof DirectorCall.infer;

/** A `called` decision's data, or undefined for any other. */
export function readDirectorCall(data: unknown): DirectorCall | undefined {
  const parsed = DirectorCall(data);
  return parsed instanceof type.errors ? undefined : parsed;
}

export const DoneChecksCall = type({
  "+": "reject",
  plugin: "string > 0",
  checks: type("string > 0").array().atLeastLength(1),
});
