import type {
  DebugBundleRequest,
  ProjectDiagnostics,
  WorkspaceDiagnostics,
} from "@corbits-builder/schemas/diagnostics";
import { downloadName } from "@corbits-builder/schemas/download-name";
import { zip } from "@corbits/zip";
import type { RunLog } from "../core/runtime.ts";
import type { ProjectRecord } from "../db/store.ts";
import { attachment } from "../projects/shared.ts";
import type { Scrub } from "./scrub.ts";

type Data = string | Uint8Array<ArrayBuffer>;
/** A project's share of the bundle: its files, and the lines the README describes them with. */
type ProjectShare = { readme: string[]; files: { path: string; data: Data }[] };

/** What a debug bundle is made of, read before it is packed. */
export type BundleParts = {
  request: DebugBundleRequest;
  snapshot: WorkspaceDiagnostics | ProjectDiagnostics;
  scrub: Scrub;
  // Opened inside a project: every run's log, and its export or why the export could not be made,
  // since a broken project is what gets debugged.
  project?:
    | {
        record: ProjectRecord;
        coordinatorRunId: string | null;
        logs: readonly RunLog[];
        files: ReadonlyMap<string, Data> | Error;
      }
    | undefined;
};

const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function projectShare({
  coordinatorRunId,
  logs,
  files,
}: NonNullable<BundleParts["project"]>): ProjectShare {
  const folder = ({ summary }: RunLog) =>
    `runs/${summary.runId === coordinatorRunId ? "coordinator" : (summary.childKey?.split("/").at(-1) ?? summary.director)}-${summary.runId}`;
  return {
    readme: [
      "- `runs/<run>/events.jsonl`: Core's event log of that run, one event a line, as Core replays it.",
      "- `runs/<run>/summary.json`, `shell.json`, `model-turns.json`, `compactions.json`: read out of the log.",
      files instanceof Error
        ? `- \`project/EXPORT-FAILED.txt\`: the project's export failed: ${files.message}`
        : "- `project/`: the project's export, as Export gives it: project.json and its files.",
      "",
      "## Runs",
      "",
      ...logs.map(
        (log) =>
          `- \`${folder(log)}\`: ${log.summary.director}, ${log.summary.phase}, ${String(log.events.length)} events`,
      ),
    ],
    files: [
      ...logs.flatMap((log) =>
        Object.entries({
          "events.jsonl": log.events
            .map((event) => `${JSON.stringify(event)}\n`)
            .join(""),
          "summary.json": pretty(log.summary),
          "shell.json": pretty(log.shellCalls),
          "model-turns.json": pretty(log.modelTurns),
          "compactions.json": pretty(log.compactions),
        }).map(([name, data]) => ({ path: `${folder(log)}/${name}`, data })),
      ),
      ...(files instanceof Error
        ? [
            {
              path: "project/EXPORT-FAILED.txt",
              data: `${files.stack ?? files.message}\n`,
            },
          ]
        : [...files].map(([path, data]) => ({
            path: `project/${path}`,
            data,
          }))),
    ],
  };
}

/**
 * The debug bundle as a zip: the report, the snapshot and what the interface saw, and inside a
 * project every run's log and the project's export, each with every known secret value removed.
 */
export async function debugBundleResponse(
  parts: BundleParts,
): Promise<Response> {
  const { request, snapshot, scrub } = parts;
  const { build } = snapshot;
  const bundledAt = new Date().toISOString();
  const project = parts.project && projectShare(parts.project);
  const readme = [
    `# Debug bundle for ${parts.project === undefined ? `workspace ${snapshot.tenantId}` : `project ${parts.project.record.projectId}`}`,
    "",
    `Opened the feedback form: ${request.report.openedAt}`,
    `Bundled: ${bundledAt}`,
    `Server: v${build.serverVersion} (${build.commit ?? "commit unknown"}), Core ${build.coreVersion}`,
    "",
    "Every secret value the server holds was removed before packing; each shows as `[secret removed]`.",
    "",
    "- `report.json`: what the person expected and what happened, and when they opened the form.",
    "- `snapshot.json`: the diagnostics snapshot the form showed.",
    "- `client.json`: what the interface saw: its build, its errors, its failed requests, its event stream.",
    ...(project?.readme ?? []),
    "",
  ].join("\n");
  const files = [
    { path: "README.md", data: readme },
    { path: "report.json", data: pretty({ ...request.report, bundledAt }) },
    { path: "snapshot.json", data: pretty(snapshot) },
    { path: "client.json", data: pretty(request.client) },
    ...(project?.files ?? []),
  ].map(({ path, data }) => ({
    path: scrub.text(path),
    data: typeof data === "string" ? scrub.text(data) : scrub.bytes(data),
  }));
  const name = `${downloadName(parts.project?.record.title ?? "workspace", ["debug", bundledAt.slice(0, 19).replaceAll(":", "")], "project")}.zip`;
  return new Response(await zip(files), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": attachment(name),
      "cache-control": "no-store",
    },
  });
}
