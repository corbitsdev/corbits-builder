// The shapes of what the run's log carries between the seams and the worker: module op inputs and
// outputs, and the spawn requests a tool result's detail names. The public types are their
// inferences, so each is declared once.
import { DoneChecks } from "@corbits-builder/schemas/activity";
import { DoneChecksCall } from "@corbits-builder/schemas/check-detail";
import { type } from "arktype";

export const BoundModelShape = type({
  kind: "string",
  model: "string",
  contextTokens: "number",
  softCapTokens: "number",
  cacheTtlMs: "number",
  "routineEffort?": "'low' | 'medium' | 'high' | 'max'",
});

export const FinishCheckRequestShape = type({
  role: "string",
  checkBeforeDone: "boolean",
  fileBeforeDone: "boolean",
  done: "string[]",
});

export const FinishCheckReportShape = type({
  accessRefused: "boolean",
  holds: type({ reason: "string" }).array(),
  "doneChecks?": type({ call: DoneChecksCall, result: DoneChecks }),
});

export const SpawnRequestShape = type({
  childRunId: "string > 0",
  ref: "string > 0",
  content: "string",
  "conversation?": "unknown[]",
  plugin: "string",
  action: "string",
  "presents?": "string[]",
  "concept?": "string",
});
