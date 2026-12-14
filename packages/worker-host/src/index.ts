// The Corbits Core worker with Builder's ports. The hub's worker folder supplies the policy, model
// binding, delta sink, module adapters and MCP servers; this package wires them into Core.
import {
  coreDirector,
  coreTools,
  moduleAdapters,
} from "@corbits-builder/agent-runtime";
import { createProvider } from "@corbits-builder/inference-providers";
import { composeWorkerHost } from "./compose.ts";
import type { WorkerHost, WorkerHostOptions } from "./contract.ts";

export type {
  DeltaRelayBody,
  InferenceDeltaFrame,
  InferenceDeltaSink,
  McpServers,
  McpServerSpec,
  ModelBinding,
  ModelDelta,
  PolicyRequest,
  PolicyVerdict,
  ToolPolicy,
  WorkerHost,
  WorkerHostOptions,
} from "./contract.ts";
export { remoteDeltaSink } from "./remote-delta-sink.ts";

export function createWorkerHost(options: WorkerHostOptions): WorkerHost {
  return composeWorkerHost(options, {
    coreDirector,
    coreTools,
    moduleAdapters,
    createProvider,
  });
}
