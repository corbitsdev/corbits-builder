import type { QueryClient } from "@tanstack/react-query";
import { ProductApiError } from "@corbits-builder/client";
import type { RunStep } from "@corbits-builder/schemas/activity";
import {
  isApproved,
  type ArtifactListItem,
  type LiveApp,
} from "@corbits-builder/schemas/artifact";
import type { ConversationQuestion } from "@corbits-builder/schemas/conversation";
import type { ModelCatalog } from "@corbits-builder/schemas/models";
import type { PlanView, PlanViewStep } from "@corbits-builder/schemas/plan";
import type { ProjectView } from "@corbits-builder/schemas/project";
import type { LiveRunStates } from "@corbits-builder/schemas/project-status";
import { workspaceTenantId } from "../api/auth.ts";
import { productClient } from "../api/transport.ts";
import { keys } from "../queries/keys.ts";
import type { ModelChoiceField } from "../queries/model-choice.ts";
import { redactString, redactValue } from "./redact.ts";

const MAX_ACTIONS = 50;
const MAX_ERRORS = 30;
const MAX_SPECIALIST_TRACES = 5;
const MAX_SUMMARY_ACTIONS = 10;
const MAX_SUMMARY_ERRORS = 8;
const INTERACTIVE_SELECTOR =
  "button, a, [role='button'], [role='tab'], [role='menuitem']";

type UserAction = {
  at: string;
  disabled?: boolean | undefined;
  kind: "click" | "route";
  label?: string | undefined;
  route: string;
  selector?: string | undefined;
  tag?: string | undefined;
  target: string;
  x?: number | undefined;
  xPct?: number | undefined;
  y?: number | undefined;
  yPct?: number | undefined;
};

type ClientError = {
  at: string;
  message: string;
  source: "mutation" | "query" | "rejection" | "runtime";
};

export type ProblemReportCollector = {
  collect: (ctx: {
    client: QueryClient;
    now: string;
    projectId: string | null;
    signal?: AbortSignal | undefined;
  }) => Promise<unknown> | unknown;
  id: string;
  scope: "global" | "project";
};

const recentActions: UserAction[] = [];
const recentErrors: ClientError[] = [];

function pushAction(action: Omit<UserAction, "at" | "route">): void {
  const route =
    typeof window !== "undefined" ? redactString(window.location.pathname) : "";
  recentActions.push({ at: new Date().toISOString(), route, ...action });
  if (recentActions.length > MAX_ACTIONS) recentActions.shift();
}

const MAX_LABEL_LENGTH = 40;
const MAX_SELECTOR_DEPTH = 4;
const UNSAFE_LABEL_PATTERN = /demo\s*login|password|secret|token|@|·/i;

function safeControlLabel(el: Element): string | null {
  if (el.closest("input, textarea, select, [contenteditable]")) return null;
  const raw = (
    el.textContent?.trim() ||
    el.getAttribute("aria-label")?.trim() ||
    ""
  ).replace(/\s+/g, " ");
  if (raw.length === 0 || UNSAFE_LABEL_PATTERN.test(raw)) return null;
  return redactString(raw).slice(0, MAX_LABEL_LENGTH);
}

function describeNode(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const testId = el.getAttribute("data-testid");
  if (testId) return `${tag}[data-testid="${testId}"]`;
  const slot = el.getAttribute("data-slot");
  if (slot) return `${tag}[data-slot="${slot}"]`;
  const role = el.getAttribute("role");
  if (role) return `${tag}[role="${role}"]`;
  return tag;
}

function buildSelectorPath(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && parts.length < MAX_SELECTOR_DEPTH) {
    if (cur.tagName === "HTML" || cur.tagName === "BODY") break;
    parts.unshift(describeNode(cur));
    cur = cur.parentElement;
  }
  return parts.join(" > ");
}

function captureClickAction(event: MouseEvent): void {
  if (!(event.target instanceof Element)) return;
  const clicked = event.target;
  const control = clicked.closest(INTERACTIVE_SELECTOR);
  const tag = clicked.tagName.toLowerCase();
  const selector = buildSelectorPath(clicked);
  const label = control ? safeControlLabel(control) : null;
  const disabled =
    (control instanceof HTMLButtonElement && control.disabled) ||
    control?.getAttribute("aria-disabled") === "true" ||
    undefined;
  const x = Math.round(event.clientX);
  const y = Math.round(event.clientY);
  const vw = typeof window !== "undefined" ? window.innerWidth : 0;
  const vh = typeof window !== "undefined" ? window.innerHeight : 0;
  const xPct = vw > 0 ? Math.round((x / vw) * 100) : undefined;
  const yPct = vh > 0 ? Math.round((y / vh) * 100) : undefined;
  const labelPart = label ? ` "${label}"` : "";
  const disabledPart = disabled ? " [disabled]" : "";
  const coords =
    xPct !== undefined && yPct !== undefined
      ? ` @ ${String(x)},${String(y)} (${String(xPct)}%,${String(yPct)}%)`
      : "";
  pushAction({
    disabled,
    kind: "click",
    label: label ?? undefined,
    selector,
    tag,
    target: `${selector}${labelPart}${disabledPart}${coords}`,
    x,
    xPct,
    y,
    yPct,
  });
}

type CachedArtifact = Pick<
  ArtifactListItem,
  "approvedVersion" | "kind" | "version" | "writtenFor"
>;

type CachedRoom = {
  artifacts?: readonly CachedArtifact[] | undefined;
  conversation?: {
    questions?: readonly ConversationQuestion[] | undefined;
  };
  inFlight?: readonly { role: string; runId: string }[] | undefined;
  plan?: PlanView | undefined;
};

type UiStateSnapshot = {
  activeTabs: string[];
  openDialogs: string[];
  openDropdowns: string[];
};

function readUiState(): UiStateSnapshot {
  if (typeof document === "undefined") {
    return { activeTabs: [], openDialogs: [], openDropdowns: [] };
  }
  const describe = (el: Element) => {
    const label = safeControlLabel(el);
    return label ? `${describeNode(el)} "${label}"` : describeNode(el);
  };
  const openDialogs = [
    ...document.querySelectorAll("dialog[open], [role='dialog']"),
  ]
    .slice(0, 5)
    .map(describe);
  const openDropdowns = [
    ...document.querySelectorAll(
      "[role='menu'], [role='listbox'], [aria-expanded='true']",
    ),
  ]
    .slice(0, 8)
    .map(describe);
  const activeTabs = [
    ...document.querySelectorAll("[role='tab'][aria-selected='true']"),
  ]
    .slice(0, 5)
    .map(describe);
  return { activeTabs, openDialogs, openDropdowns };
}

function formatArtifactLine(item: CachedArtifact): string {
  let status = "draft";
  if (isApproved(item)) status = "approved";
  return `- ${item.kind} (v${String(item.version)}, ${status})`;
}

function errorCodeOf(cause: unknown): string {
  if (cause instanceof ProductApiError)
    return `http_${String(cause.response.status)}`;
  if (cause instanceof Error && cause.name.length > 0) return cause.name;
  return "unknown_error";
}

function recordError(source: ClientError["source"], cause: unknown): void {
  let message = "Unknown error";
  if (cause instanceof ProductApiError) {
    message = `HTTP ${String(cause.response.status)}: ${cause.message}`;
  } else if (cause instanceof Error && cause.message.length > 0) {
    message = cause.message;
  } else if (typeof cause === "string" && cause.length > 0) {
    message = cause;
  }
  recentErrors.push({
    at: new Date().toISOString(),
    message: redactString(message),
    source,
  });
  if (recentErrors.length > MAX_ERRORS) recentErrors.shift();
}

export function errorMessageFromEvent(event: {
  error?: unknown;
  message?: string;
}): string {
  if (event.error !== null && event.error !== undefined) {
    if (event.error instanceof Error && event.error.message.length > 0)
      return event.error.message;
    if (!(event.error instanceof Error)) return String(event.error);
  }
  if (event.message !== undefined && event.message.length > 0)
    return event.message;
  return "Uncaught error";
}

function isRoutineLiveAppConflict(
  queryKey: readonly unknown[],
  error: unknown,
): boolean {
  return (
    queryKey.includes("liveApp") &&
    error instanceof ProductApiError &&
    error.response.status === 409
  );
}

export function startErrorCapture(client: QueryClient): () => void {
  const unsubQueries = client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "error") {
      if (isRoutineLiveAppConflict(event.query.queryKey, event.action.error))
        return;
      recordError("query", event.action.error);
    }
  });
  const unsubMutations = client.getMutationCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "error") {
      recordError("mutation", event.action.error);
    }
  });
  const onError = (event: ErrorEvent) =>
    recordError("runtime", errorMessageFromEvent(event));
  const onRejection = (event: PromiseRejectionEvent) =>
    recordError("rejection", event.reason);
  const onClick = (event: MouseEvent) => captureClickAction(event);
  if (typeof window !== "undefined") {
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("click", onClick, { capture: true });
  }
  return () => {
    unsubQueries();
    unsubMutations();
    if (typeof window !== "undefined") {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("click", onClick, { capture: true });
    }
    recentActions.length = 0;
    recentErrors.length = 0;
  };
}

/** Allowlists per-step metadata so raw tool arguments and result bodies stay out of traces. */
export function summarizeRunStep(step: RunStep) {
  return {
    argumentKeys: Object.keys(step.arguments),
    at: step.at,
    callId: step.callId,
    isError: step.result?.isError,
    name: step.name,
  };
}

async function settle<T>(
  promise: Promise<T>,
): Promise<[T, undefined] | [undefined, string]> {
  try {
    return [await promise, undefined];
  } catch (cause) {
    return [undefined, errorCodeOf(cause)];
  }
}

function readSession(now: string) {
  if (typeof window === "undefined") {
    return { pathname: "/", timestamp: now, userAgent: "", viewport: "0x0" };
  }
  return {
    pathname: redactString(window.location.pathname),
    timestamp: now,
    userAgent: window.navigator.userAgent,
    viewport: `${String(window.innerWidth)}x${String(window.innerHeight)}`,
  };
}

function readModelConfig(client: QueryClient) {
  const catalog = client.getQueryData<ModelCatalog>(keys.modelCatalog);
  const choice = client.getQueryData<ModelChoiceField>(keys.modelChoiceField);
  const providers = (catalog?.providers ?? []).map((p) => ({
    connected: p.connections.some(
      (c) => c.status === "connected" || c.credentialSet,
    ),
    id: p.id,
    plugin: p.plugin,
  }));
  return {
    activeProfile: choice?.value?.profile ?? null,
    automaticProfile: catalog?.automaticProfile ?? null,
    providers,
  };
}

function flattenPlanSteps(steps: readonly PlanViewStep[]) {
  const flat: {
    id: string;
    runId?: string | undefined;
    state: string;
    title: string;
  }[] = [];
  for (const step of steps) {
    if ("steps" in step) {
      flat.push({ id: step.id, state: step.state, title: step.title });
      for (const child of step.steps) {
        flat.push({
          id: child.id,
          runId: child.runId,
          state: child.state,
          title: child.title,
        });
      }
      continue;
    }
    flat.push({
      id: step.id,
      runId: step.runId,
      state: step.state,
      title: step.title,
    });
  }
  return flat;
}

async function collectProjectTrace(projectId: string, signal?: AbortSignal) {
  const [tid, tenantErr] = await settle(workspaceTenantId());
  if (tenantErr !== undefined) return { error: tenantErr, projectId };
  const api = productClient();
  const [[proj, projErr], [plan, planErr], [app, appErr], [runs, runsErr]] =
    await Promise.all([
      settle(api.project(tid, projectId, signal)),
      settle(api.projectPlan(tid, projectId, signal)),
      settle(api.liveApp(tid, projectId, signal)),
      settle(api.projectRunStates(tid, projectId, signal)),
    ]);

  let planSteps: ReturnType<typeof flattenPlanSteps> | undefined;
  if (plan !== undefined) planSteps = flattenPlanSteps(plan.steps);
  // Omit demoLogin credentials and project.title (which holds the user's opening prompt).
  let liveApp: Record<string, unknown> | undefined;
  if (app !== undefined) {
    liveApp = {
      error: app.error,
      phase: app.phase,
      source: app.source,
      state: app.state,
      version: app.version,
    };
  }
  const project = {
    coordinatorRunId: proj?.coordinatorRunId,
    liveApp,
    liveAppError: appErr,
    openQuestionIds: plan?.asked.map((q) => q.signalName),
    openScreenIds: plan?.screens.map((s) => `${s.plugin}:${s.action}`),
    planError: planErr,
    planSteps,
    projectError: projErr,
    projectId,
    runsError: runsErr,
    status: proj?.status,
  };
  if (proj === undefined) return { project, traces: { specialists: [] } };

  const seen = new Set<string>();
  const coordId = proj.coordinatorRunId;
  if (coordId) seen.add(coordId);
  const targets: { role: string; runId: string }[] = [];
  const addTarget = (role: string, runId?: string) => {
    if (!runId || seen.has(runId)) return;
    seen.add(runId);
    targets.push({ role, runId });
  };
  for (const r of runs?.runs ?? []) addTarget(r.role, r.runId);
  for (const s of [...(planSteps ?? [])].reverse()) addTarget(s.title, s.runId);

  const readTrace = async (role: string, runId: string) => {
    const [data, fetchError] = await settle(
      api.runSteps(proj.tenantId, runId, signal),
    );
    if (fetchError !== undefined) return { fetchError, role, runId };
    return {
      error: data.error,
      role,
      runId,
      status: data.status,
      steps: data.steps.map(summarizeRunStep),
    };
  };
  let coordPromise: Promise<unknown> = Promise.resolve(undefined);
  if (coordId) coordPromise = readTrace("coordinator", coordId);
  const [coordinator, specialists] = await Promise.all([
    coordPromise,
    Promise.all(
      targets
        .slice(0, MAX_SPECIALIST_TRACES)
        .map((t) => readTrace(t.role, t.runId)),
    ),
  ]);
  return { project, traces: { coordinator, specialists } };
}

export function recordRouteAction(pathname: string): void {
  pushAction({ kind: "route", target: redactString(pathname) });
}

const DEFAULT_COLLECTORS: readonly ProblemReportCollector[] = [
  { id: "session", scope: "global", collect: (ctx) => readSession(ctx.now) },
  { id: "uiState", scope: "global", collect: () => readUiState() },
  { id: "actions", scope: "global", collect: () => [...recentActions] },
  { id: "errors", scope: "global", collect: () => [...recentErrors] },
  {
    id: "modelConfig",
    scope: "global",
    collect: (ctx) => readModelConfig(ctx.client),
  },
  {
    id: "project",
    scope: "project",
    collect: (ctx) => {
      if (ctx.projectId === null) return undefined;
      return collectProjectTrace(ctx.projectId, ctx.signal);
    },
  },
];

/** Builds a structured redacted Markdown summary synchronously from local cache only. */
export function collectSummary(
  client: QueryClient,
  projectId: string | null,
  now = new Date().toISOString(),
): string {
  const session = readSession(now);
  const models = readModelConfig(client);
  const ui = readUiState();
  const lines = [
    "# Builder Problem Summary",
    "",
    "## Session",
    `- Time: ${session.timestamp}`,
    `- Route: ${session.pathname}`,
    `- Viewport: ${session.viewport}`,
    `- Browser: ${session.userAgent}`,
    `- Model profile: ${models.activeProfile ?? models.automaticProfile ?? "none"}`,
  ];
  const stateLines: string[] = [];
  if (ui.activeTabs.length > 0)
    stateLines.push(`- Active tabs: ${ui.activeTabs.join(", ")}`);
  if (ui.openDialogs.length > 0)
    stateLines.push(`- Open dialogs: ${ui.openDialogs.join(", ")}`);
  if (ui.openDropdowns.length > 0)
    stateLines.push(`- Open dropdowns: ${ui.openDropdowns.join(", ")}`);
  let room: CachedRoom | undefined;
  let runs: LiveRunStates | undefined;
  if (projectId !== null) {
    const proj = client.getQueryData<ProjectView>(keys.project.of(projectId));
    const app = client.getQueryData<LiveApp>(keys.liveApp.of(projectId));
    room = client.getQueryData<CachedRoom>(keys.projectRoom.of(projectId));
    runs = client.getQueryData<LiveRunStates>(
      keys.projectRunStates.of(projectId),
    );
    stateLines.unshift(
      `- Project: ${projectId} (${proj?.status ?? "unknown"})`,
    );
    if (proj?.coordinatorRunId)
      stateLines.push(`- Coordinator run: ${proj.coordinatorRunId}`);
    if (app) stateLines.push(`- Live app: ${app.state}`);
    const openQs =
      room?.conversation?.questions?.filter((q) => q.status === "open") ?? [];
    if (openQs.length > 0)
      stateLines.push(`- Open questions: ${String(openQs.length)}`);
  }
  if (stateLines.length > 0) {
    lines.push("", "## Active Page State", ...stateLines);
  }
  const artifacts = room?.artifacts ?? [];
  if (artifacts.length > 0) {
    lines.push("", "## Files & Artifacts");
    for (const item of artifacts) lines.push(formatArtifactLine(item));
  }
  const steps = room?.plan ? flattenPlanSteps(room.plan.steps) : [];
  if (steps.length > 0) {
    lines.push("", "## Plan");
    for (const step of steps) {
      const suffix = step.runId ? ` (${step.runId})` : "";
      lines.push(`- [${step.state}] ${step.title}${suffix}`);
    }
  }
  const liveRuns = runs?.runs ?? [];
  if (liveRuns.length > 0) {
    lines.push("", "## Active Runs");
    for (const run of liveRuns) {
      lines.push(`- ${run.role}: ${run.state} (${run.runId})`);
    }
  }
  const actionsTail = recentActions.slice(-MAX_SUMMARY_ACTIONS);
  if (actionsTail.length > 0) {
    lines.push("", "## Recent Actions");
    for (const act of actionsTail)
      lines.push(`- [${act.at}] ${act.kind} ${act.target}`);
  }
  const tail = recentErrors.slice(-MAX_SUMMARY_ERRORS);
  if (tail.length > 0) {
    lines.push("", "## Recent Errors");
    for (const err of tail)
      lines.push(`- [${err.at}] (${err.source}) ${err.message}`);
  }
  return redactString(lines.join("\n"));
}

/** Collects a full redacted JSON trace on demand when the user downloads it. */
export async function collectTrace(
  client: QueryClient,
  projectId: string | null,
  signal?: AbortSignal,
  extraCollectors: readonly ProblemReportCollector[] = [],
): Promise<unknown> {
  const ctx = { client, now: new Date().toISOString(), projectId, signal };
  const collectors = [...DEFAULT_COLLECTORS, ...extraCollectors].filter(
    (c) => c.scope !== "project" || projectId !== null,
  );
  const entries = await Promise.all(
    collectors.map(async (c): Promise<[string, unknown]> => {
      try {
        return [c.id, await c.collect(ctx)];
      } catch (cause) {
        return [c.id, { collectorError: errorCodeOf(cause) }];
      }
    }),
  );
  return redactValue({
    summary: collectSummary(client, projectId, ctx.now),
    ...Object.fromEntries(entries),
  });
}
