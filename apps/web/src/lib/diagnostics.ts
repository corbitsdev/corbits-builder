import type {
  FeedbackReport,
  ProjectDiagnostics,
  RunDiagnostics,
  ServerError,
  WorkspaceDiagnostics,
} from "@corbits-builder/schemas/diagnostics";
import type { DiagnosticLogSnapshot } from "./diagnostic-log.ts";

/** What the interface knows of itself: its build, where it is, and the browser it runs in. */
export type ClientDetails = {
  version: string;
  commit: string | null;
  builtAt: string;
  path: string;
  platform: string;
  browser: string;
};

/** The server's diagnostics as the form has them: still coming, read, or not readable. */
export type ServerRead =
  | { state: "reading" }
  | { state: "failed"; reason: string }
  | { state: "read"; diagnostics: WorkspaceDiagnostics | ProjectDiagnostics };

export type DiagnosticsInput = {
  client: ClientDetails;
  server: ServerRead;
  log: DiagnosticLogSnapshot;
  /** What the person wrote in the form; the version readout copies the details without one. */
  report?: FeedbackReport;
  /** The project on screen, whose event stream the summary reports. */
  projectId?: string;
};

function isProject(
  diagnostics: WorkspaceDiagnostics | ProjectDiagnostics,
): diagnostics is ProjectDiagnostics {
  return "project" in diagnostics;
}

export function clientDetails(): ClientDetails {
  return {
    version: __BUILDER_VERSION__,
    commit: __BUILDER_COMMIT__,
    builtAt: __BUILDER_BUILT_AT__,
    path: typeof window === "undefined" ? "unknown" : window.location.pathname,
    platform:
      typeof navigator !== "undefined" && Boolean(navigator.platform)
        ? navigator.platform
        : "unknown",
    browser:
      typeof navigator !== "undefined" && navigator.userAgent !== ""
        ? navigator.userAgent
        : "unknown",
  };
}

const short = (commit: string | null) =>
  commit === null ? "commit unknown" : commit.slice(0, 12);

const firstLine = (text: string) => text.split("\n", 1)[0] ?? "";

function ago(at: string, now: string): string {
  const seconds = Math.max(
    0,
    Math.round((Date.parse(now) - Date.parse(at)) / 1000),
  );
  if (seconds < 90) return `${String(seconds)}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${String(minutes)}m ago`;
  return `${String(Math.round(minutes / 60))}h ago`;
}

function quoted(text: string): string {
  const trimmed = text.trim();
  return trimmed === "" ? "(not given)" : trimmed;
}

function buildLines(client: ClientDetails, server: ServerRead): string[] {
  const lines = [
    `Client: v${client.version} (${short(client.commit)}, built ${client.builtAt})`,
  ];
  if (server.state === "reading") return [...lines, "Server: reading…"];
  if (server.state === "failed")
    return [...lines, `Server: not readable (${server.reason})`];
  const { build, plugins } = server.diagnostics;
  lines.push(
    `Server: v${build.serverVersion} (${short(build.commit)}${build.committedAt === null ? "" : `, committed ${build.committedAt}`}), started ${build.startedAt}`,
  );
  if (
    build.serverVersion !== client.version ||
    (build.commit !== null &&
      client.commit !== null &&
      build.commit !== client.commit)
  )
    lines.push(
      "  ! The page is from a different build than the server runs: reload it.",
    );
  lines.push(
    `Core ${build.coreVersion} · Bun ${build.bunVersion} · ${build.os.platform} ${build.os.release} ${build.os.arch} · ${build.mode}`,
    `Plugins: ${plugins.map((plugin) => `${plugin.handle} ${plugin.version ?? "?"}${plugin.enabled ? "" : " (off)"}`).join(", ")}`,
  );
  return lines;
}

// A heading and its lines; the summary sets each apart with a blank line.
function section(title: string, lines: readonly string[]): string {
  return [`## ${title}`, ...lines].join("\n");
}

function counted(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

// An empty group still names itself, so a reader knows it was looked at.
function group<T>(
  name: string,
  items: readonly T[],
  line: (item: T) => string,
) {
  return items.length === 0
    ? [`${name}: none`]
    : [`${name} (${String(items.length)}):`, ...items.map(line)];
}

function runLine(run: RunDiagnostics, now: string, coordinator: boolean) {
  const name = coordinator
    ? "coordinator"
    : run.agent === undefined
      ? run.director
      : `${run.agent.plugin}/${run.agent.action} (${run.agent.runId})`;
  const last =
    run.lastEvent === undefined
      ? "no events"
      : `last event #${String(run.lastEvent.seq)} ${run.lastEvent.kind} ${ago(run.lastEvent.at, now)}`;
  const parts = [
    `${name} ${run.runId}: ${run.phase}`,
    last,
    `${counted(run.inferences, "model call")}, ${String(run.usage.input + run.usage.cacheRead)} in / ${String(run.usage.output)} out tokens`,
  ];
  if (run.modelErrors > 0)
    parts.push(
      `${counted(run.modelErrors, "model error")}, last #${String(run.lastModelError?.seq ?? 0)} ${run.lastModelError?.code ?? ""}: ${firstLine(run.lastModelError?.message ?? "")}`,
    );
  if (run.compactions > 0)
    parts.push(
      `${counted(run.compactions, "compaction")}, last #${String(run.lastCompactionSeq ?? 0)}`,
    );
  parts.push(
    `${counted(run.shellCalls, "shell call")}, ${String(run.failedShellCalls)} failed`,
  );
  const lines = [`- ${parts.join(" · ")}`];
  for (const gate of run.openGates)
    lines.push(
      `  gate ${gate.gateId} (${gate.type}${gate.reason === undefined ? "" : `, ${gate.reason}`}) open since ${gate.openedAt}`,
    );
  if (run.error !== undefined) lines.push(`  failed: ${firstLine(run.error)}`);
  return lines;
}

function projectSections(
  { project, capturedAt }: ProjectDiagnostics,
  log: DiagnosticLogSnapshot,
): string[] {
  const stream = log.streams.find(
    (each) => each.projectId === project.projectId,
  );
  return [
    section(
      "Runs",
      project.runs.flatMap((run) =>
        runLine(run, capturedAt, run.runId === project.coordinatorRunId),
      ),
    ),
    section("Event stream", [
      stream === undefined
        ? "Not opened in this window."
        : `${stream.connected ? "connected" : "disconnected"} since ${stream.since} · last event id ${String(stream.lastEventId)} · ${counted(stream.reconnects, "reconnect")}`,
    ]),
  ];
}

function configurationLines(
  diagnostics: WorkspaceDiagnostics | ProjectDiagnostics,
): string[] {
  const { configuration } = diagnostics;
  const set = configuration.credentials.filter((each) => each.set);
  const unset = configuration.credentials.filter((each) => !each.set);
  return [
    `Profile: ${configuration.profile ?? "none"}`,
    ...configuration.roles.map(
      (role) =>
        `Role ${role.role} (${role.tier}): ${role.provider} ${role.model}, effort ${role.effort}`,
    ),
    `Isolation: ${configuration.isolation}`,
    `Credentials set: ${set.map((each) => each.name).join(", ") || "none"}`,
    `Credentials not set: ${unset.map((each) => each.name).join(", ") || "none"}`,
    `User secrets: ${String(configuration.userSecrets)}`,
    ...(isProject(diagnostics)
      ? [
          `Project values set: ${diagnostics.project.valuesSet.join(", ") || "none"}`,
        ]
      : []),
  ];
}

function serverErrorLine(error: ServerError): string {
  const request =
    error.method === undefined ? "" : ` ${error.method} ${error.path ?? ""}`;
  const status =
    error.status === undefined
      ? ""
      : ` ${String(error.status)}${error.code === undefined ? "" : ` ${error.code}`}`;
  return `- ${error.at}${request}${status}: ${firstLine(error.message)}`;
}

function errorLines(input: DiagnosticsInput): string[] {
  const { errors, failedRequests } = input.log;
  const server =
    input.server.state === "read" ? input.server.diagnostics.serverErrors : [];
  return [
    ...group(
      "Page",
      errors,
      (error) => `- ${error.at} ${error.kind}: ${firstLine(error.message)}`,
    ),
    ...group(
      "Failed requests",
      failedRequests,
      (request) =>
        `- ${request.at} ${request.method} ${request.path} ${String(request.status)}${request.code === undefined ? "" : ` ${request.code}`}`,
    ),
    ...group("Server", server, serverErrorLine),
  ];
}

function locationLines(
  { client, projectId }: DiagnosticsInput,
  read: WorkspaceDiagnostics | undefined,
  project: ProjectDiagnostics | undefined,
): string[] {
  const projectAt =
    project === undefined
      ? projectId === undefined
        ? []
        : [`Project: ${projectId}`]
      : [
          `Project: ${project.project.projectId} (${project.project.status})`,
          `Coordinator run: ${project.project.coordinatorRunId ?? "none"}`,
          `Active: ${
            project.project.runs
              .filter(
                (run) =>
                  !["done", "failed", "cancelled", "idle"].includes(run.phase),
              )
              .map(
                (run) =>
                  `${run.agent?.plugin ?? run.director} ${run.runId} (${run.phase})`,
              )
              .join(", ") || "none"
          }`,
          `Open questions: ${project.project.openQuestions.join(", ") || "none"}`,
        ];
  return [
    `Path: ${client.path}`,
    `Workspace: ${read?.tenantId ?? "unknown"}`,
    ...projectAt,
    `Platform: ${client.platform}`,
    `Browser: ${client.browser}`,
  ];
}

/**
 * The report a person copies: what they expected and what happened, then ids, versions, states and
 * recent errors. Nothing a person wrote in the project and no secret, so it is safe to paste anywhere.
 */
export function buildDiagnosticSummary(input: DiagnosticsInput): string {
  const { client, server, report } = input;
  const read = server.state === "read" ? server.diagnostics : undefined;
  const project = read !== undefined && isProject(read) ? read : undefined;
  return [
    ...(report === undefined
      ? []
      : [
          section("Report", [
            `Opened the form: ${report.openedAt}`,
            `Expected: ${quoted(report.expected)}`,
            `Happened: ${quoted(report.happened)}`,
          ]),
        ]),
    section("Build", buildLines(client, server)),
    section("Location", locationLines(input, read, project)),
    ...(project === undefined ? [] : projectSections(project, input.log)),
    ...(read === undefined
      ? []
      : [section("Configuration", configurationLines(read))]),
    section("Recent errors", errorLines(input)),
  ].join("\n\n");
}

/** How many errors the summary carries, from every source together, for the form to say so. */
export function recentErrorCount(input: DiagnosticsInput): number {
  return (
    input.log.errors.length +
    input.log.failedRequests.length +
    (input.server.state === "read"
      ? input.server.diagnostics.serverErrors.length
      : 0)
  );
}
