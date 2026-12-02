import { type } from "arktype";
import { zip, type ZipEntry } from "@corbits/zip";
import { getLogger } from "@intx/log";
import type { WorkflowRunEvent } from "@intx/hub-sessions";
import {
  DiagnosticsAudit,
  DiagnosticsManifest,
  DiagnosticsProject,
  DiagnosticsRun,
  DiagnosticsSpan,
} from "@corbits-builder/schemas/diagnostics";
import { downloadName } from "@corbits-builder/schemas/download-name";
import { ProjectId } from "@corbits-builder/schemas/project";
import { diagnosticsWording } from "../config/diagnostics.ts";
import type { Actor } from "../lib/actor.ts";
import { ProjectError } from "../projects/errors.ts";
import { requestErrorMetadata } from "../request-error.ts";
import type { FinishedSpan } from "../telemetry/run-spans.ts";
import { toOtlpTracesJson } from "../telemetry/run-export.ts";
import { createRedactor, REDACTED } from "./redact.ts";

const log = getLogger(["corbits-builder", "hub", "diagnostics"]);

export type StoredRun = {
  runId: string;
  /** Absent until the run has an address, and with it a log. */
  address: string | undefined;
  status: string;
  createdAt: Date;
  endedAt: Date | undefined;
  failureCode: string | undefined;
  failureMessage: string | undefined;
};

/** What an export reads; each read refuses with a ProjectError when the actor may not make it. */
export type DiagnosticsStore = {
  now(): Date;
  /** The project once the actor may read it, with the values no export may carry. */
  project(
    actor: Actor,
    projectId: string,
  ): Promise<{
    title: string;
    privateValues: Readonly<Record<string, unknown>>;
  }>;
  /**
   * The workspace's projects the person reads, each with who they are in it, once the actor may
   * manage the workspace's settings.
   */
  workspaceProjects(
    actor: Actor,
    userId: string,
  ): Promise<{ projectId: string; actor: Actor }[]>;
  runs(actor: Actor): Promise<StoredRun[]>;
  runEvents(run: StoredRun): Promise<WorkflowRunEvent[]>;
  audit(actor: Actor, projectId: string): Promise<DiagnosticsAudit>;
  spans(projectId: string): FinishedSpan[];
};

type ProjectFiles = {
  projectId: string;
  /** Where the project's files sit in the archive. */
  directory: string;
  entries: ZipEntry[];
};

export type DiagnosticsService = ReturnType<typeof createDiagnosticsService>;

const SLUG_LENGTH = 40;

/**
 * The name a project's folder and trace download carry: its title in lowercase letters, digits and
 * hyphens, then its id. The title is redacted first and left out when anything was removed from
 * it, since what stays beside a removed secret can still give it away.
 */
function buildProjectExportSlug(
  redact: (value: unknown) => unknown,
  title: string,
  projectId: string,
): string {
  const redacted = redact(title);
  if (typeof redacted !== "string" || redacted.includes(REDACTED))
    return projectId;
  const slug = redacted
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_LENGTH)
    .replace(/^-+|-+$/g, "");
  if (slug === "") return projectId;
  return `${slug}-${projectId}`;
}

export function createDiagnosticsService(store: DiagnosticsStore) {
  async function projectFiles(
    actor: Actor,
    rawProjectId: string,
  ): Promise<ProjectFiles & { slug: string }> {
    const projectId = ProjectId(rawProjectId);
    if (projectId instanceof type.errors)
      throw new ProjectError(400, "invalid_project_id");
    const { title, privateValues } = await store.project(actor, projectId);
    const redact = createRedactor(privateValues);
    const slug = buildProjectExportSlug(redact, title, projectId);
    const directory = `projects/${slug}`;
    const entries: ZipEntry[] = [];
    // The one way a project's file enters the archive, so none is written unredacted.
    const write = (name: string, lines: readonly unknown[]) =>
      entries.push({
        path: `${directory}/${name}`,
        data: lines.map((line) => JSON.stringify(redact(line))).join("\n"),
      });

    const runs: DiagnosticsRun[] = [];
    for (const run of await store.runs(actor)) {
      let events: number | null = null;
      try {
        const committed = await store.runEvents(run);
        write(`runs/${run.runId}.jsonl`, committed);
        events = committed.length;
      } catch (error) {
        const { errorType, errorLocations } = requestErrorMetadata(error);
        log.error("Run log unreadable for a diagnostics export", {
          runId: run.runId,
          errorType,
          errorLocations,
        });
      }
      runs.push({
        runId: run.runId,
        status: run.status,
        createdAt: run.createdAt.toISOString(),
        endedAt: run.endedAt?.toISOString() ?? null,
        failureCode: run.failureCode ?? null,
        failureMessage: run.failureMessage ?? null,
        events,
      });
    }
    const spans = DiagnosticsSpan.array().assert(
      store.spans(projectId).map((span) => ({
        ...span,
        // Redact by attribute name before OTLP turns the names into key/value entries.
        attributes: redact(span.attributes),
      })),
    );
    write("spans.json", [toOtlpTracesJson(spans)]);
    const audit = DiagnosticsAudit.assert(await store.audit(actor, projectId));
    write("audit.json", [audit]);
    write("project.json", [
      DiagnosticsProject.assert({
        projectId,
        title,
        runs,
        spans: spans.length,
        auditEvents: audit.length,
      }),
    ]);
    return { projectId, slug, directory, entries };
  }

  async function pack(
    scope: DiagnosticsManifest["scope"],
    projects: readonly ProjectFiles[],
  ) {
    const manifest = DiagnosticsManifest.assert({
      format: "corbits-builder.diagnostics",
      version: 1,
      scope,
      exportedAt: store.now().toISOString(),
      redaction: "credentials_and_private_values_removed",
      projects: projects.map(({ projectId, directory }) => ({
        projectId,
        directory,
      })),
    });
    return zip([
      { path: "manifest.json", data: JSON.stringify(manifest, null, 2) },
      ...projects.flatMap(({ entries }) => entries),
    ]);
  }

  return {
    /** One project's run logs, agent spans and audit events, redacted, as a zip named after it. */
    async projectTrace(actor: Actor, projectId: string) {
      const files = await projectFiles(actor, projectId);
      return {
        filename: `${files.slug}-trace.zip`,
        archive: await pack("project", [files]),
      };
    },
    /**
     * The same for the projects of the workspace the person reads, in one zip: all of them, or
     * only those in `projectIds`. An id that is not one of them is left out.
     */
    async workspace(
      actor: Actor,
      userId: string,
      projectIds?: readonly string[],
    ) {
      let members = await store.workspaceProjects(actor, userId);
      if (projectIds !== undefined) {
        const named = new Set(projectIds);
        members = members.filter((member) => named.has(member.projectId));
      }
      const projects: ProjectFiles[] = [];
      for (const member of members) {
        try {
          projects.push(await projectFiles(member.actor, member.projectId));
        } catch (error) {
          const { errorType, errorLocations } = requestErrorMetadata(error);
          log.error("Project unreadable for a diagnostics export", {
            projectId: member.projectId,
            errorType,
            errorLocations,
          });
          // Its title was not read, so its folder carries the id alone.
          const directory = `projects/${member.projectId}`;
          projects.push({
            projectId: member.projectId,
            directory,
            entries: [
              {
                path: `${directory}/error.json`,
                data: JSON.stringify({
                  error: diagnosticsWording.projectUnavailable,
                }),
              },
            ],
          });
        }
      }
      const day = store.now().toISOString().slice(0, 10);
      return {
        filename: `${downloadName("diagnostics", [day])}.zip`,
        archive: await pack("workspace", projects),
      };
    },
  };
}
