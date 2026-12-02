import {
  cacheAwareCompaction,
  trimHistory,
} from "@corbits-builder/agent-compaction";
import {
  createDirector,
  dropDegenerateTurn,
} from "@corbits-builder/agent-director";
import { createCoordinatorAgent } from "@corbits-builder/coordinator/agent";
import { createCoordinatorWorkflow } from "@corbits-builder/coordinator";
import { createReadArtifactTools } from "../../artifacts/tools.ts";
import { FINISH_CHECK_HOLDS } from "../../config/checks.ts";
import {
  MODEL_FAILURE_REPLIES,
  PROMPT_CACHE_RETENTION,
} from "../../config/models.ts";
import { createExecuteTools } from "../../plugins/tools.ts";
import { roleInference } from "../role-inference.ts";
import { savedResultTools } from "../saved-result-tools.ts";
import { nativePackageName } from "../package-name.ts";

const { source, contextWindow, timeouts, parameters } =
  roleInference("coordinator");
const inputTokens = contextWindow - parameters.maxTokens;
const compacting = createDirector(nativePackageName("coordinator"), {
  compaction: cacheAwareCompaction(PROMPT_CACHE_RETENTION, inputTokens),
  finishCheckHolds: FINISH_CHECK_HOLDS,
  failureReplies: MODEL_FAILURE_REPLIES,
});
const agent = createCoordinatorAgent({
  director: compacting.build({
    contextWindow,
    timeouts,
    compactAt: 0.6,
    // The coordinator's run is the project's; nothing starts a failed one again.
    replyOnFailure: true,
  }),
  id: "coordinator",
  capabilities: [],
  inference: { ...source, parameters },
  tools: [createReadArtifactTools(), createExecuteTools(), savedResultTools],
});
const workflow = createCoordinatorWorkflow({
  id: "corbits-builder-coordinator",
  address: "coordinator",
  agent,
  inference: { literal: parameters },
  grantRequirements: [
    { resource: "sb-project:*", action: "read", source: "creator" },
    { resource: "sb-project:*", action: "manage", source: "creator" },
    { resource: "sb-artifact:*", action: "write", source: "creator" },
    { resource: "workflow:*", action: "create", source: "creator" },
    { resource: "asset:*", action: "read", source: "creator" },
    { resource: "credential:*", action: "read", source: "creator" },
  ],
});
// The directors module of this package: the director the agent names and the compactors it uses.
export const director = compacting.factory;
export const historyCompactor = trimHistory(inputTokens);
export const degenerateTurnCompactor = dropDegenerateTurn;
export default workflow;
