import { type } from "arktype";
import { RoleName } from "./roles.ts";
import { RunBlock } from "./activity.ts";

// What a run's own native tool events showed the server since it started: its turns, its latest calls
// as "tool subject", and the files its successful write_file and edit_file calls wrote.
export const RunProgress = type({
  "+": "reject",
  turns: "number.integer >= 0",
  recent: type("string > 0").array().atMostLength(5),
  filesWritten: "number.integer >= 0",
  files: type("string > 0").array().atMostLength(8),
  lastActivityAt: "string > 0",
});
export type RunProgress = typeof RunProgress.infer;

// A specialist run Interchange reports as deployed or running in the project.
export const InFlightRun = type({
  "+": "reject",
  runId: "string > 0",
  role: RoleName,
  startedAt: "string > 0",
  // Interchange's run status: deployed until its first assignment arrives, then running.
  status: "'deployed' | 'running'",
  // Mid-turn; parked between turns waiting for mail, which is idle, not at work; or mid-turn but
  // held on an approval only the person can give, so nothing moves until they answer.
  state: "'working' | 'waiting' | 'approval'",
  // When the current state began, once the server has seen the run start or end a turn.
  "since?": "string > 0",
  // The design concept a designer run works on, filed as that concept's design_option.
  "concept?": "string > 0",
  "progress?": RunProgress,
});
export type InFlightRun = typeof InFlightRun.infer;

// A specialist run Interchange settled as failed, with the error its terminal event carries.
export const FailedRun = type({
  "+": "reject",
  runId: "string > 0",
  role: RoleName,
  endedAt: "string > 0",
  "error?": { "+": "reject", message: "string", "code?": "string" },
});
export type FailedRun = typeof FailedRun.infer;

// The plugin action the coordinator started a specialist run for, recorded before its assignment,
// with the id of the plan step it does when the coordinator could tell which.
export const RunAction = type({
  "+": "reject",
  runId: "string > 0",
  plugin: "string > 0",
  action: "string > 0",
  "step?": "string > 0",
});

// A run's action as the coordinator records it on starting the run, with what the action's start
// keeps for the run: a record, as the action's definition declares one, and project values the
// action writes.
export const RunActionStart = RunAction.merge({
  "+": "reject",
  "record?": "unknown",
  "values?": { "[string]": "unknown" },
});

// A run the coordinator started in the project, at work or ended lately.
export const ProjectRun = RunAction.merge({
  "concept?": "string > 0",
  // Interchange's run status.
  status: "'deployed' | 'running' | 'completed' | 'failed' | 'cancelled'",
  // While it runs, as inFlight says it: working, waiting between turns, or held on an approval; or
  // starting, before its first turn.
  "state?": "'starting' | 'working' | 'waiting' | 'approval'",
  startedAt: "string > 0",
  "endedAt?": "string > 0",
  // Its latest tool call as tool and what it was given, and when it last acted, as far as the server saw.
  "lastActivity?": "string > 0",
  "lastActivityAt?": "string > 0",
  // Why a failed run stopped.
  "error?": "string > 0",
  // What stopped a run that was blocked.
  "blocked?": RunBlock,
});
export type ProjectRun = typeof ProjectRun.infer;
export const ProjectRuns = type({ "+": "reject", runs: ProjectRun.array() });

// How long one run of a check may take on the server, attempts of a retrying check each.
export const CHECK_MS = 30_000;

// A check of a plugin to run on its input, against the project as saved.
export const CheckRun = type({
  "+": "reject",
  plugin: "string > 0",
  action: "string > 0",
  "input?": "object",
});

// What running a check answers: its result, or for one that keeps trying, the id of the record its
// result will be written to.
export const CheckRan = type({
  "+": "reject",
  ran: "true",
  checkId: "string > 0",
  plugin: "string > 0",
  action: "string > 0",
  result: "'pass' | 'fail'",
  summary: "string > 0",
  evidence: "string[]",
}).or({
  "+": "reject",
  started: "true",
  checkId: "string > 0",
  plugin: "string > 0",
  action: "string > 0",
});

// The latest record of one check of the project, for one input.
export const CheckRecord = type({
  "+": "reject",
  checkId: "string > 0",
  plugin: "string > 0",
  action: "string > 0",
  input: "object",
  result: "'pass' | 'fail' | 'skipped'",
  summary: "string > 0",
  evidence: "string[]",
  // What it read, each at the version it read: the app, each document, approval and value.
  versions: { "[string]": "string | number | boolean | null" },
  // Whether each of those is still what the project has saved.
  current: "boolean",
  // The facts a pass or skip of it makes true while it is current.
  returns: "string[]",
  // A person's principal, the coordinator's run, or the server.
  triggeredBy: "string > 0",
  "skippedBy?": "string > 0",
  createdAt: "string > 0",
});
export type CheckRecord = typeof CheckRecord.infer;
export const CheckList = type({ "+": "reject", checks: CheckRecord.array() });
