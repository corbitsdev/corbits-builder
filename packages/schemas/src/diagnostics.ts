import { type } from "arktype";

// What a developer reads to find where Builder went wrong: ids, versions, states and counts, never
// what the person wrote or a secret's value, so the snapshot is safe to paste anywhere.

const TokenUsage = type({
  "+": "reject",
  input: "number",
  output: "number",
  cacheRead: "number",
  cacheWrite: "number",
  thinking: "number",
});

// A request the server failed or a failure it hit on its own: the refusal's code when it sent one.
export const ServerError = type({
  "+": "reject",
  at: "string",
  message: "string",
  "method?": "string",
  "path?": "string",
  "status?": "number",
  "code?": "string",
});
export type ServerError = typeof ServerError.infer;

// Where a run is: ended, or running and asking a person, waiting on the model, running a tool, or
// resting until something arrives. A compaction happens inside one decision, so it is never a state
// a run is seen in; a run's compactions are counted instead.
export const RunPhase = type(
  "'pending' | 'inferring' | 'running_tool' | 'waiting_on_gate' | 'idle' | 'done' | 'failed' | 'cancelled'",
);
export type RunPhase = typeof RunPhase.infer;

export const RunDiagnostics = type({
  "+": "reject",
  runId: "string",
  // The Core director the run is under: the coordinator's project director, or the child director.
  director: "string",
  // The Builder run a child director works for, with the plugin action that started it.
  "agent?": {
    "+": "reject",
    runId: "string",
    plugin: "string",
    action: "string",
    role: "string",
    status: "string",
  },
  phase: RunPhase,
  openGates: type({
    "+": "reject",
    gateId: "string",
    type: "string",
    openedAt: "string",
    "reason?": "string",
  }).array(),
  "lastEvent?": { "+": "reject", seq: "number", at: "string", kind: "string" },
  inferences: "number",
  usage: TokenUsage,
  compactions: "number",
  "lastCompactionSeq?": "number",
  modelErrors: "number",
  "lastModelError?": {
    "+": "reject",
    seq: "number",
    at: "string",
    message: "string",
    "code?": "string",
  },
  shellCalls: "number",
  failedShellCalls: "number",
  "error?": "string",
});
export type RunDiagnostics = typeof RunDiagnostics.infer;

export const WorkspaceDiagnostics = type({
  "+": "reject",
  capturedAt: "string",
  tenantId: "string",
  build: {
    "+": "reject",
    serverVersion: "string",
    commit: "string | null",
    committedAt: "string | null",
    startedAt: "string",
    coreVersion: "string",
    bunVersion: "string",
    os: {
      "+": "reject",
      platform: "string",
      release: "string",
      arch: "string",
    },
    mode: "'single-user' | 'hosted'",
  },
  plugins: type({
    "+": "reject",
    handle: "string",
    version: "string | null",
    enabled: "boolean",
  }).array(),
  configuration: {
    "+": "reject",
    profile: "string | null",
    roles: type({
      "+": "reject",
      role: "string",
      tier: "string",
      provider: "string",
      model: "string",
      effort: "string",
    }).array(),
    isolation: "string",
    // Model connections and plugin credentials by name, and whether each is set; never a value.
    credentials: type({
      "+": "reject",
      name: "string",
      set: "boolean",
    }).array(),
    userSecrets: "number",
  },
  serverErrors: ServerError.array(),
});
export type WorkspaceDiagnostics = typeof WorkspaceDiagnostics.infer;

export const ProjectDiagnostics = WorkspaceDiagnostics.merge({
  project: {
    "+": "reject",
    projectId: "string",
    status: "string",
    coordinatorRunId: "string | null",
    openQuestions: "string[]",
    // The project values that are set, by key; what they hold stays in the bundle.
    valuesSet: "string[]",
    runs: RunDiagnostics.array(),
  },
});
export type ProjectDiagnostics = typeof ProjectDiagnostics.infer;

// What the person said went wrong, and when they opened the form, to find the spot in the logs.
export const FeedbackReport = type({
  "+": "reject",
  openedAt: "string",
  expected: "string",
  happened: "string",
});
export type FeedbackReport = typeof FeedbackReport.infer;

// The debug bundle's request: the report and what the interface itself saw, which the server
// cannot know, such as its own errors and its event stream.
export const DebugBundleRequest = type({
  "+": "reject",
  report: FeedbackReport,
  client: "Record<string, unknown>",
});
export type DebugBundleRequest = typeof DebugBundleRequest.infer;
