import { type } from "arktype";
import { RoleName } from "./roles.ts";

export const RunStatus = type(
  "'running' | 'completed' | 'failed' | 'cancelled'",
);
export type RunStatus = typeof RunStatus.infer;

// A child director run the server reports as running in the project.
export const InFlightRun = type({
  "+": "reject",
  runId: "string > 0",
  role: RoleName,
  startedAt: "string > 0",
  status: "'running'",
  state: "'working' | 'waiting' | 'approval'",
  "since?": "string > 0",
  "concept?": "string > 0",
});
export type InFlightRun = typeof InFlightRun.infer;

// A child director run the server settled as failed, with the error its terminal event carries.
export const FailedRun = type({
  "+": "reject",
  runId: "string > 0",
  role: RoleName,
  endedAt: "string > 0",
  "error?": { "+": "reject", message: "string", "code?": "string" },
});
export type FailedRun = typeof FailedRun.infer;
