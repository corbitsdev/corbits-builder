// The Builder types of the worker's ports. The hub's worker folder supplies the policy, model
// binding, delta sink, module adapters and MCP servers; this package wires them into Core.
import type {
  AgentAdapters,
  AgentDirector,
  RunRef,
} from "@corbits-builder/agent-runtime";
import type { ProviderBinding } from "@corbits-builder/inference-providers";

export type ModelDelta =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking"; readonly thinking: string }
  | {
      readonly type: "tool_call";
      readonly id: string;
      readonly name: string;
      readonly argumentsJson: string;
    };

/** `attempt` is the provider port's own resample ordinal within one intent; a new attempt restarts the partial. */
export type InferenceDeltaFrame = {
  readonly runId: string;
  readonly intentId: string;
  readonly attempt: number;
  readonly ordinal: number;
  readonly deltas: readonly ModelDelta[];
};
export interface InferenceDeltaSink {
  /** Never throws, never awaits: live text is lossy and must not slow the model call. */
  publish(frame: InferenceDeltaFrame): void;
}

/** What `remoteDeltaSink` posts to `<url>/<runId>`: the run's frames of one batch, in order. */
export type DeltaRelayBody = {
  readonly frames: readonly InferenceDeltaFrame[];
};

export interface ModelBinding {
  bind(
    run: RunRef,
    source: { readonly sourceId: string; readonly model?: string },
    signal: AbortSignal,
  ): Promise<ProviderBinding>;
}

export type PolicyRequest = {
  readonly run: RunRef;
  readonly call: {
    readonly id: string;
    readonly name: string;
    readonly arguments: Record<string, unknown>;
  };
};
export type PolicyVerdict =
  | { readonly decision: "allow" }
  /** `request` is a GateRequest. */
  | {
      readonly decision: "ask";
      readonly request: unknown;
      readonly reason?: string;
    };
export interface ToolPolicy {
  decide(request: PolicyRequest, signal: AbortSignal): Promise<PolicyVerdict>;
}

/**
 * An MCP server reached over Streamable HTTP. Every server the hub supplies is one; a spawned
 * server would inherit the hub's environment through Core's stdio adapter, so none is offered.
 */
export type McpServerSpec = {
  readonly name: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
};
export interface McpServers {
  /** The MCP servers this run's agent may use; none for most roles. */
  servers(run: RunRef, signal: AbortSignal): Promise<readonly McpServerSpec[]>;
}

export interface WorkerHost extends AsyncDisposable {
  readonly stopped: Promise<void>;
}

export type WorkerHostOptions = {
  readonly endpoint: {
    readonly endpoint: string;
    readonly token: string;
    readonly fetch?: (url: string, init?: RequestInit) => Promise<Response>;
    /** Allows a plain http endpoint that is not loopback, which Core refuses otherwise. */
    readonly insecure?: boolean;
  };
  readonly directors: readonly AgentDirector[];
  readonly models: ModelBinding;
  readonly policy: ToolPolicy;
  readonly deltas: InferenceDeltaSink;
  readonly adapters: AgentAdapters;
  readonly mcp: McpServers;
  readonly concurrency: number;
  /** How long a run's lease is held after each decision: 30_000. */
  readonly lingerMs: number;
  onError(error: unknown, runId?: string): void;
};
