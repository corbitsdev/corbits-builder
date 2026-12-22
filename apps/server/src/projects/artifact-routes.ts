import { recordedParts } from "@corbits-builder/plugin";
import type {
  ArtifactListItem,
  FailedRun,
  FilesAddress,
  InFlightRun,
  UserManual,
} from "@corbits-builder/schemas/artifact";
import { MATERIAL_KIND } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import { json, readJsonBody, refuse, type Router } from "../auth/router.ts";
import {
  filesAddress,
  folderKey,
  shotsByFolder,
  type FiledFolder,
} from "./files.ts";
import type { Core } from "../core/runtime.ts";
import {
  artifactReader,
  findArtifact,
  rasterImageMediaType,
  readArtifactContent,
  readProjectBytes,
  StaleDocumentVersionError,
  versionOf,
  type Artifact,
  type ProjectData,
} from "./project.ts";
import {
  manualPictures,
  redactGrantUrls,
  type RouteContext,
} from "./project-routes-helpers.ts";
import { attachment } from "./shared.ts";
import { materialContent } from "./transfer.ts";

const ApprovalBody = type({
  version: "number.integer >= 1",
  "sha256?": "string > 0",
});

function isDesignFolder(kind: string) {
  return kind === "design" || kind === "design_option";
}

/** The project's filed work as the web app lists it. */
async function artifactList(data: ProjectData) {
  const designFolders = new Map<string, FiledFolder>();
  for (const artifact of data.artifacts) {
    if (!isDesignFolder(artifact.kind)) continue;
    const files = artifact.versions.at(-1)?.files;
    if (files) designFolders.set(artifact.artifactId, files);
  }
  const shotsMap = await shotsByFolder([...designFolders.values()]);
  const artifacts: ArtifactListItem[] = data.artifacts.flatMap((artifact) => {
    const latest = artifact.versions.at(-1);
    if (!latest) return [];
    const designFolder = designFolders.get(artifact.artifactId);
    const shots = designFolder && shotsMap.get(folderKey(designFolder));
    const parts = designFolder && recordedParts(data.values, latest.sha256);
    return [
      {
        artifactId: artifact.artifactId,
        kind: artifact.kind,
        title: artifact.title,
        version: latest.version,
        sha256: latest.sha256,
        filedAt: latest.filedAt,
        ...(artifact.approvedVersion
          ? { approvedVersion: artifact.approvedVersion }
          : {}),
        ...(artifact.approvedAt ? { approvedAt: artifact.approvedAt } : {}),
        ...(latest.writtenFor ? { writtenFor: latest.writtenFor } : {}),
        ...(latest.files
          ? {
              files: {
                ...filesAddress(latest.files, artifact.title),
                ...(shots ? { shots } : {}),
                ...(parts ? { parts } : {}),
              },
            }
          : {}),
        ...(Array.isArray(latest.openQuestions) &&
        latest.openQuestions.length > 0
          ? { openQuestionCount: latest.openQuestions.length }
          : {}),
      },
    ];
  });
  const inFlight: InFlightRun[] = data.runs
    .filter((run) => run.status === "running" || run.status === "paused")
    .map((run): InFlightRun => ({
      runId: run.runId,
      role: run.role,
      startedAt: run.startedAt,
      status: "running",
      state: run.state,
      ...(run.stretchAt ? { since: run.stretchAt } : {}),
      ...(run.concept ? { concept: run.concept } : {}),
    }));
  const failed: FailedRun[] = data.runs
    .filter((run) => run.status === "failed")
    .map((run) => ({
      runId: run.runId,
      role: run.role,
      endedAt: run.endedAt ?? run.startedAt,
      ...(run.error ? { error: { message: redactGrantUrls(run.error) } } : {}),
    }));
  return {
    artifacts,
    inFlight,
    failed,
    appBuilt: artifacts.some((item) => item.kind === "app"),
  };
}

async function readContent(
  core: Core,
  projectId: string,
  artifact: Artifact,
  version?: number,
) {
  if (artifact.kind !== MATERIAL_KIND)
    return readArtifactContent(core, projectId, artifact, version);
  const entry = versionOf(artifact, version);
  const blob = entry?.blob;
  const bytes = blob && (await readProjectBytes(core, projectId, blob));
  return (
    bytes && {
      version: entry,
      content: materialContent(bytes, blob.mediaType),
    }
  );
}

export function mountArtifactRoutes(
  router: Router,
  prefix: string,
  ctx: RouteContext,
) {
  router.get(
    `${prefix}/artifacts`,
    ctx.withRecord(async (record, request) => {
      const { data } = await ctx.conversationSnapshot(record, request);
      return json(await artifactList(data));
    }),
  );
  router.get(
    `${prefix}/artifacts/:artifactId`,
    ctx.withRecord(async (record, request, url, { artifactId = "" }) => {
      const { data } = await ctx.conversationSnapshot(record, request);
      const artifact = findArtifact(data, artifactId);
      const wanted = url.searchParams.get("version");
      const read =
        artifact &&
        (await readContent(
          ctx.core(),
          record.projectId,
          artifact,
          wanted ? Number(wanted) : undefined,
        ));
      if (!artifact || !read)
        return refuse(404, "artifact_not_found", "No such document.");
      const filed = read.version.files;
      let shots: string[] | undefined;
      let parts: FilesAddress["parts"];
      if (filed && isDesignFolder(artifact.kind)) {
        const shotsMap = await shotsByFolder([filed]);
        shots = shotsMap.get(folderKey(filed));
        parts = recordedParts(data.values, read.version.sha256);
      }
      let pictures: UserManual["pictures"] | undefined;
      if (artifact.kind === "user_manual" && filed === undefined) {
        const resolved = await manualPictures(
          artifactReader(ctx.core(), record.projectId),
          ctx.projectRoot(record.projectId),
          data,
          read.content,
        );
        if (Object.keys(resolved).length > 0) pictures = resolved;
      }
      return json({
        artifactId,
        kind: artifact.kind,
        title: artifact.title,
        version: read.version.version,
        sha256: read.version.sha256,
        filedAt: read.version.filedAt,
        content: read.content,
        ...(filed
          ? {
              files: {
                ...filesAddress(filed, artifact.title),
                ...(shots ? { shots } : {}),
                ...(parts ? { parts } : {}),
              },
            }
          : {}),
        ...(pictures === undefined ? {} : { pictures }),
        ...(Array.isArray(read.version.openQuestions)
          ? { openQuestions: read.version.openQuestions }
          : {}),
      });
    }),
  );
  // Every artifact id has a hyphen; the pattern leaves /materials/accepted to its own route.
  router.get(
    `${prefix}/materials/:artifactId{[^/]+-[^/]+}`,
    ctx.withRecord(async (record, request, url, { artifactId = "" }) => {
      const { data } = await ctx.conversationSnapshot(record, request);
      const material = data.artifacts.find(
        (artifact) =>
          artifact.artifactId === artifactId && artifact.kind === MATERIAL_KIND,
      );
      const wanted = url.searchParams.get("v");
      const entry =
        material &&
        versionOf(material, wanted === null ? undefined : Number(wanted));
      const raw =
        entry?.blob &&
        (await readProjectBytes(ctx.core(), record.projectId, entry.blob));
      if (!material || !raw)
        return refuse(404, "material_not_found", "No such attached file.");
      const bytes = Buffer.from(raw);
      const image = rasterImageMediaType(bytes);
      return new Response(bytes, {
        headers: {
          "content-type": image ?? "application/octet-stream",
          "content-disposition": image ? "inline" : attachment(material.title),
          "x-content-type-options": "nosniff",
          "cache-control":
            wanted === null
              ? "private, no-store"
              : "private, max-age=31536000, immutable",
        },
      });
    }),
  );
  router.post(
    `${prefix}/artifacts/:artifactId/approval`,
    ctx.changes(
      ctx.withSession(async (session, request, _url, { artifactId = "" }) => {
        const body = ApprovalBody(await readJsonBody(request));
        if (body instanceof type.errors)
          return refuse(400, "invalid_approval", body.summary);
        const artifact = session.project.artifact(artifactId);
        if (!artifact)
          return refuse(404, "artifact_not_found", "No such document.");
        const saved = artifact.versions.find(
          (entry) => entry.version === body.version,
        );
        if (!saved)
          return refuse(
            404,
            "artifact_version_not_found",
            "No such document version.",
          );
        if (body.sha256 !== undefined && saved.sha256 !== body.sha256)
          return refuse(
            409,
            "artifact_version_mismatch",
            "The document changed before it was approved.",
          );
        let recorded: boolean;
        try {
          recorded = await session.project.approve(
            artifact.artifactId,
            body.version,
            "pane",
          );
        } catch (error) {
          if (error instanceof StaleDocumentVersionError)
            return refuse(409, "stale_document_version", error.message);
          throw error;
        }
        if (recorded) {
          await session.note(
            `The person approved ${artifact.kind} v${String(body.version)} ("${artifact.title}").`,
            true,
          );
        }
        return json({
          artifactId: artifact.artifactId,
          kind: artifact.kind,
          version: body.version,
        });
      }),
    ),
  );
}
