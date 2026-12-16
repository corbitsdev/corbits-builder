import type {
  ArtifactListItem,
  FailedRun,
  InFlightRun,
} from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import { json, readJsonBody, refuse, type Router } from "../auth/router.ts";
import { filesAddress } from "./files.ts";
import {
  findArtifact,
  readArtifactContent,
  type ProjectData,
} from "./project.ts";
import {
  redactGrantUrls,
  type RouteContext,
} from "./project-routes-helpers.ts";

const ApprovalBody = type({
  version: "number.integer >= 1",
  "sha256?": "string > 0",
});

function artifactList(data: ProjectData) {
  const artifacts: ArtifactListItem[] = data.artifacts.flatMap((artifact) => {
    const latest = artifact.versions.at(-1);
    if (!latest) return [];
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
          ? { files: filesAddress(latest.files, artifact.title) }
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
    .map((run) => ({
      runId: run.runId,
      role: run.role,
      startedAt: run.startedAt,
      status: "running" as const,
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

export function mountArtifactRoutes(
  router: Router,
  prefix: string,
  ctx: RouteContext,
) {
  router.get(
    `${prefix}/artifacts`,
    ctx.withRecord(async (record, request) => {
      const { data } = await ctx.conversationSnapshot(record, request);
      return json(artifactList(data));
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
        (await readArtifactContent(
          artifact,
          wanted ? Number(wanted) : undefined,
        ));
      if (!artifact || !read)
        return refuse(404, "artifact_not_found", "No such document.");
      return json({
        artifactId,
        kind: artifact.kind,
        title: artifact.title,
        version: read.version.version,
        sha256: read.version.sha256,
        filedAt: read.version.filedAt,
        content: read.content,
        ...(read.version.files
          ? { files: filesAddress(read.version.files, artifact.title) }
          : {}),
        ...(Array.isArray(read.version.openQuestions)
          ? { openQuestions: read.version.openQuestions }
          : {}),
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
        const recorded = await session.project.approve(
          artifact.artifactId,
          body.version,
          "pane",
        );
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
