import { contentDispositionHeader } from "@corbits/artifacts";
import {
  ApprovalRound,
  ApprovalRoundList,
  RecordReviewerDecision,
  StartApprovalRound,
  TriageDecisionInput,
} from "@corbits-builder/schemas/approval-round";
import type { TenantEnv } from "@intx/hub-api";
import type { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { body, security } from "../http/route-parts.ts";
import { mailRunAsCaller } from "../mail/caller-mail.ts";
import { actorOf } from "../projects/authorization.ts";
import { ProjectError } from "../projects/errors.ts";
import type {
  ApprovalRoundService,
  PackageZipReviewerFilter,
} from "./approval-rounds.ts";
import type { ReviewStarts } from "./review-commands.ts";

export function mountApprovalRoundRoutes(
  app: Hono<TenantEnv>,
  service: ApprovalRoundService,
  starts: ReviewStarts,
  nativeFetch?: (request: Request) => Promise<Response>,
) {
  app.get(
    "/:projectId/packages/:version/zip",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "downloadApprovalPackageZip",
      description:
        "Packs a filed approval_package version into a deterministic zip archive containing deck.pptx, deck.pdf, README.md, manifest.json, and any grounded supporting documents.",
      security,
      parameters: [
        {
          name: "version",
          in: "path",
          required: true,
          schema: { type: "integer", minimum: 1 },
        },
        {
          name: "roundId",
          in: "query",
          required: false,
          schema: { type: "string" },
        },
        {
          name: "reviewerId",
          in: "query",
          required: false,
          schema: { type: "string" },
        },
        {
          name: "reviewerName",
          in: "query",
          required: false,
          schema: { type: "string" },
        },
        {
          name: "persona",
          in: "query",
          required: false,
          schema: { type: "string" },
        },
      ],
      responses: {
        200: {
          description: "The approval package zip archive",
          content: {
            "application/zip": { schema: { type: "string", format: "binary" } },
          },
        },
        400: { description: "Invalid package version" },
        404: { description: "Approval package version not found" },
      },
    }),
    async (c) => {
      const rawVersion = c.req.param("version");
      const version = Number(rawVersion);
      if (!Number.isInteger(version) || version < 1) {
        throw new ProjectError(400, "invalid_package_version", {
          version: rawVersion,
        });
      }
      const roundId = c.req.query("roundId");
      const reviewerId = c.req.query("reviewerId");
      const reviewerName = c.req.query("reviewerName");
      const persona = c.req.query("persona");
      const filter: PackageZipReviewerFilter = {};
      if (roundId !== undefined) filter.roundId = roundId;
      if (reviewerId !== undefined) filter.reviewerId = reviewerId;
      if (reviewerName !== undefined) filter.reviewerName = reviewerName;
      if (persona !== undefined) filter.persona = persona;
      const { filename, archive } = await service.packageZip(
        actorOf(c),
        c.req.param("projectId"),
        version,
        filter,
      );
      return new Response(archive, {
        headers: {
          "content-type": "application/zip",
          "content-disposition": contentDispositionHeader(
            "attachment",
            filename,
          ),
        },
      });
    },
  );

  app.get(
    "/:projectId/approval-rounds",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "listApprovalRounds",
      description:
        "Lists the project's approval rounds, newest first, with each reviewer's current state and recorded decision.",
      security,
      responses: {
        200: {
          description: "The project's approval rounds",
          content: {
            "application/json": { schema: resolver(ApprovalRoundList) },
          },
        },
      },
    }),
    async (c) => {
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const rounds = await service.list(current, projectId, () =>
        starts.canStart(current, projectId),
      );
      return c.json(rounds);
    },
  );

  app.post(
    "/:projectId/approval-rounds",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "startApprovalRound",
      description:
        "Approves the exact approval_package version and SHA-256 as the calling person and opens a review round for the named reviewers.",
      security,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: resolver(StartApprovalRound) },
        },
      },
      responses: {
        200: {
          description: "The created approval round",
          content: {
            "application/json": { schema: resolver(ApprovalRound) },
          },
        },
        400: { description: "Invalid approval round input" },
        403: { description: "Caller is not a person who manages the project" },
        404: { description: "Approval package version not found" },
        409: { description: "Package has a newer version than the one shared" },
      },
    }),
    async (c) => {
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const input = await body(c);
      await starts.admit(current, projectId, input);
      const round = await service.start(current, projectId, input);
      return c.json(round);
    },
  );

  app.post(
    "/:projectId/approval-rounds/:roundId/reviewers/:reviewerId/decision",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "recordReviewerDecision",
      description:
        "Records or amends a reviewer's decision (approve, request_changes, or comment) with optional overall note and per-slide notes while the round is open.",
      security,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: resolver(RecordReviewerDecision) },
        },
      },
      responses: {
        200: {
          description: "The updated approval round",
          content: {
            "application/json": { schema: resolver(ApprovalRound) },
          },
        },
        400: { description: "Invalid reviewer decision" },
        403: { description: "Caller is not a person who manages the project" },
        404: { description: "Round or reviewer not found" },
        409: { description: "Round is already expired or settled" },
      },
    }),
    async (c) => {
      const current = actorOf(c);
      const input = await body(c);
      const round = await service.recordDecision(
        current,
        c.req.param("projectId"),
        c.req.param("roundId"),
        c.req.param("reviewerId"),
        input,
      );
      return c.json(round);
    },
  );

  app.post(
    "/:projectId/approval-rounds/:roundId/settle",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "settleApprovalRound",
      description:
        "Marks the approval round settled once every reviewer has decided or the round has expired.",
      security,
      responses: {
        200: {
          description: "The settled approval round",
          content: {
            "application/json": { schema: resolver(ApprovalRound) },
          },
        },
        403: { description: "Caller is not a person who manages the project" },
        404: { description: "Round not found" },
        409: { description: "Reviewers are still pending on an open round" },
      },
    }),
    async (c) => {
      const round = await service.settle(
        actorOf(c),
        c.req.param("projectId"),
        c.req.param("roundId"),
      );
      return c.json(round);
    },
  );

  app.post(
    "/:projectId/approval-rounds/:roundId/triage/:itemId",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "triageReviewerFeedback",
      description:
        "Records the project owner's triage decision (incorporate, dismiss, or reply) on a reviewer feedback bullet. Only incorporating an item mails the coordinator as the owner with the quoted external feedback block.",
      security,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: resolver(TriageDecisionInput) },
        },
      },
      responses: {
        200: {
          description: "The updated approval round",
          content: {
            "application/json": { schema: resolver(ApprovalRound) },
          },
        },
        400: { description: "Invalid triage decision" },
        403: { description: "Caller is not a person who manages the project" },
        404: { description: "Round or triage item not found" },
        409: { description: "The project has no running coordinator" },
      },
    }),
    async (c) => {
      const current = actorOf(c);
      const input = await body(c);
      const round = await service.triageItem(
        current,
        c.req.param("projectId"),
        c.req.param("roundId"),
        c.req.param("itemId"),
        input,
        (runId, content) =>
          mailRunAsCaller(c, nativeFetch, current.tenantId, runId, content),
      );
      return c.json(round);
    },
  );
}
