// The worker side of the seam: a Builder agent description becomes a Corbits Core director. The
// hub and plugins see only Builder types; coreDirector, coreTools, moduleAdapters and runRefOf are
// for worker-host alone.
export type {
  RunRef,
  ToolUseContext,
  FinishRules,
  Brakes,
  CompactionBudget,
  AgentWording,
  AgentDirectorSpec,
  AgentDirector,
  SpawnRequest,
  FinishCheckRequest,
  FinishCheckReport,
  BoundModel,
  AgentAdapters,
} from "./types.ts";

export {
  agentDirector,
  coreDirector,
  coreTools,
  directorRef,
  moduleAdapters,
} from "./internal/director.ts";
export { resumeHistory } from "./internal/history.ts";
export { DELEGATION_DETAIL, delegationDetail } from "./internal/layers.ts";
/** Seam-internal, for worker-host only. */
export { runRefOf } from "./internal/tools.ts";
