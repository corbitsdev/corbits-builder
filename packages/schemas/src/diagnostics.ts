import { type } from "arktype";
import { ProjectAuditPage } from "./audit.ts";
import { ProjectId } from "./project.ts";

/** A diagnostics route takes no query: a parameter it does not know is refused, never ignored. */
export const DiagnosticsQuery = type({ "+": "reject" });

/**
 * The workspace export's query: a `projectId` for each project to export, repeated. With none,
 * every project is exported.
 */
export const DiagnosticsExportQuery = type({
  "+": "reject",
  "projectId?": ProjectId.array(),
});

/** A finished agent span before conversion to OTLP JSON. */
export const DiagnosticsSpan = type({
  "+": "reject",
  traceKey: "string",
  key: "string",
  "parentKey?": "string",
  name: "string",
  kind: type.or("'turn'", "'model'", "'tool'"),
  startTime: "number",
  endTime: "number",
  attributes: { "[string]": type.or("string", "number", "boolean") },
  "error?": "string",
});
export type DiagnosticsSpan = typeof DiagnosticsSpan.infer;

export const DiagnosticsRun = type({
  "+": "reject",
  runId: "string > 0",
  status: "string",
  createdAt: "string.date.iso",
  endedAt: "string.date.iso | null",
  failureCode: "string | null",
  failureMessage: "string | null",
  // Null when the run's log could not be read; the archive then has no file for it.
  events: "number.integer >= 0 | null",
});
export type DiagnosticsRun = typeof DiagnosticsRun.infer;

// An archive combines multiple audit pages without inheriting a single page's size limit.
export const DiagnosticsAudit = ProjectAuditPage.get("events")
  .get(0)
  .exclude("undefined")
  .array();
export type DiagnosticsAudit = typeof DiagnosticsAudit.infer;

/** A project's project.json: what its directory of the archive holds. */
export const DiagnosticsProject = type({
  "+": "reject",
  projectId: ProjectId,
  title: "string",
  runs: DiagnosticsRun.array(),
  spans: "number.integer >= 0",
  auditEvents: "number.integer >= 0",
});
export type DiagnosticsProject = typeof DiagnosticsProject.infer;

/** The archive's manifest.json: which projects the archive holds, and that it was redacted. */
export const DiagnosticsManifest = type({
  "+": "reject",
  format: "'corbits-builder.diagnostics'",
  version: "1",
  scope: type.or("'workspace'", "'project'"),
  exportedAt: "string.date.iso",
  redaction: "'credentials_and_private_values_removed'",
  projects: type({
    "+": "reject",
    projectId: ProjectId,
    // Where the project's files sit in the archive.
    directory: "string > 0",
  }).array(),
});
export type DiagnosticsManifest = typeof DiagnosticsManifest.infer;
