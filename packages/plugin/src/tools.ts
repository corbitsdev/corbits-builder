import type {
  AnnotatedToolFactory,
  BaseEnv,
} from "@intx/agent/authoring";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";

// The most a plugin's tool may require of its run: the folder it works in and the run's capabilities.
interface ToolEnv extends BaseEnv {
  toolCwd: string;
  capabilities: RuntimeCapabilities;
}

// The tools a plugin's agent brings beside the server's, each made with defineTool, given the name of
// the role the agent plays. Apart from index.ts, so an interface that reads manifests never loads
// the agent framework.
export type AgentTools = (host: {
  role: string;
}) => AnnotatedToolFactory<ToolEnv>[];
