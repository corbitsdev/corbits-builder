import { type } from "arktype";
import type { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { contentDispositionHeader } from "@corbits/artifacts";
import { zip } from "@corbits/zip";
import type { TenantEnv } from "@intx/hub-api";
import {
  ApprovalRound,
  ApprovalRoundList,
  RecordReviewerDecision,
  ReviewerDecision,
  StartApprovalRound,
  TriageDecisionInput,
  type ApprovalReviewer,
  type ApprovalRoundStatus,
  type ExpiryPreset,
  type ReviewerInput,
  type TriageItem,
  type WorkspaceReviewer,
} from "@corbits-builder/schemas/approval-round";
import { incorporatedFeedbackMessage } from "../config/approval-rounds.ts";
import type { Actor } from "../lib/actor.ts";
import { body, security } from "../http/route-parts.ts";
import { mailRunAsCaller } from "../mail/caller-mail.ts";
import { actorOf } from "../projects/authorization.ts";
import { ProjectError } from "../projects/errors.ts";
import {
  assembleApprovalPackage,
  parseApprovalPackageBundle,
  type PackageAssemblyInput,
  type PackageReviewer,
} from "./approval-package.ts";

const EXPIRY_MS: Readonly<Record<ExpiryPreset, number>> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

export const StoredReviewer = type({
  id: "string",
  name: "string",
  persona: "string",
  "email?": "string",
  "goal?": "string",
  "decision?": ReviewerDecision,
});
export type StoredReviewer = typeof StoredReviewer.infer;

export type StoredApprovalRound = {
  roundId: string;
  tenantId: string;
  projectId: string;
  artifactId: string;
  packageVersion: number;
  packageSha256: string;
  startedBy: string;
  expiry: ExpiryPreset;
  createdAt: Date;
  expiresAt: Date;
  settledAt: Date | null;
  reviewers: StoredReviewer[];
  triage: TriageItem[];
};

export type StoredPackageVersion = PackageAssemblyInput & {
  artifactId: string;
  latestVersion: number;
};

export type ApprovalRoundStore = {
  authorize(
    actor: Actor,
    projectId: string,
    action: "read" | "manage",
    requirePerson?: boolean,
  ): Promise<void>;
  readPackage(
    actor: Actor,
    projectId: string,
    version: number,
  ): Promise<StoredPackageVersion>;
  recordPackageApproval(
    actor: Actor,
    projectId: string,
    ref: { artifactId: string; version: number; sha256: string },
  ): Promise<void>;
  insertRound(round: StoredApprovalRound): Promise<void>;
  listRounds(
    tenantId: string,
    projectId: string,
  ): Promise<StoredApprovalRound[]>;
  readRound(
    tenantId: string,
    projectId: string,
    roundId: string,
  ): Promise<StoredApprovalRound | undefined>;
  updateRound(round: StoredApprovalRound): Promise<void>;
  transactRound?<T>(
    tenantId: string,
    projectId: string,
    roundId: string,
    fn: (
      round: StoredApprovalRound | undefined,
      save: (updated: StoredApprovalRound) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T>;
  listWorkspaceReviewers?(tenantId: string): Promise<WorkspaceReviewer[]>;
  saveWorkspaceReviewers?(
    tenantId: string,
    reviewers: readonly ReviewerInput[],
  ): Promise<WorkspaceReviewer[]>;
  activeCoordinatorRunId?(projectId: string): Promise<string | undefined>;
  now?(): Date;
};

export type PackageZipReviewerFilter = {
  roundId?: string;
  reviewerId?: string;
  reviewerName?: string;
  persona?: string;
};

export type ApprovalRoundService = ReturnType<
  typeof createApprovalRoundService
>;

function deriveRoundStatus(
  round: StoredApprovalRound,
  now: Date,
): ApprovalRoundStatus {
  if (round.settledAt !== null) return "settled";
  if (now.getTime() >= round.expiresAt.getTime()) return "expired";
  return "open";
}

function deriveReviewerState(
  reviewer: StoredReviewer,
  expired: boolean,
): ApprovalReviewer["state"] {
  if (reviewer.decision !== undefined) return "decided";
  if (expired) return "expired";
  return "sent";
}

function deriveReviewerView(
  reviewer: StoredReviewer,
  expired: boolean,
): ApprovalReviewer {
  return {
    id: reviewer.id,
    name: reviewer.name,
    persona: reviewer.persona,
    ...(reviewer.email === undefined ? {} : { email: reviewer.email }),
    ...(reviewer.goal === undefined ? {} : { goal: reviewer.goal }),
    state: deriveReviewerState(reviewer, expired),
    ...(reviewer.decision === undefined ? {} : { decision: reviewer.decision }),
  };
}

function serializeRound(round: StoredApprovalRound, now: Date): ApprovalRound {
  const status = deriveRoundStatus(round, now);
  const expired = now.getTime() >= round.expiresAt.getTime();
  return ApprovalRound.assert({
    roundId: round.roundId,
    projectId: round.projectId,
    artifactId: round.artifactId,
    packageVersion: round.packageVersion,
    packageSha256: round.packageSha256,
    expiry: round.expiry,
    status,
    createdAt: round.createdAt.toISOString(),
    expiresAt: round.expiresAt.toISOString(),
    ...(round.settledAt === null
      ? {}
      : { settledAt: round.settledAt.toISOString() }),
    reviewers: round.reviewers.map((reviewer) =>
      deriveReviewerView(reviewer, expired),
    ),
    triage: round.triage,
  });
}

function splitNoteBullets(rawText: string): string[] {
  return rawText
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^[-*•+]\s+/, "")
        .replace(/^\d+[.)]\s+/, "")
        .trim(),
    )
    .filter((line) => line !== "" && !line.startsWith("#"))
    .slice(0, 100);
}

function extractTriageItemsForDecision(
  roundId: string,
  reviewer: StoredReviewer,
  decision: ReviewerDecision,
): TriageItem[] {
  const items: TriageItem[] = [];
  if (decision.note !== undefined) {
    for (const text of splitNoteBullets(decision.note)) {
      items.push({
        itemId: crypto.randomUUID(),
        roundId,
        reviewerId: reviewer.id,
        reviewerName: reviewer.name,
        persona: reviewer.persona,
        text,
        status: "pending",
      });
    }
  }
  for (const slideNote of decision.slideNotes) {
    for (const text of splitNoteBullets(slideNote.text)) {
      items.push({
        itemId: crypto.randomUUID(),
        roundId,
        reviewerId: reviewer.id,
        reviewerName: reviewer.name,
        persona: reviewer.persona,
        slide: slideNote.slide,
        text,
        status: "pending",
      });
    }
  }
  return items;
}

export function createApprovalRoundService(store: ApprovalRoundStore) {
  const currentNow = () => (store.now === undefined ? new Date() : store.now());
  const roundLocks = new Map<string, Promise<unknown>>();

  async function waitForLock(
    prev: Promise<unknown> | undefined,
    gate: Promise<void>,
  ): Promise<void> {
    if (prev !== undefined) await prev;
    await gate;
  }

  async function withRoundLock<T>(
    tenantId: string,
    projectId: string,
    roundId: string,
    fn: (
      round: StoredApprovalRound | undefined,
      save: (updated: StoredApprovalRound) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T> {
    const key = `${tenantId}:${projectId}:${roundId}`;
    const prev = roundLocks.get(key);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queued = waitForLock(prev, gate);
    roundLocks.set(key, queued);
    if (prev !== undefined) await prev;
    try {
      if (store.transactRound !== undefined) {
        return await store.transactRound(tenantId, projectId, roundId, fn);
      }
      const round = await store.readRound(tenantId, projectId, roundId);
      return await fn(round, (updated) => store.updateRound(updated));
    } finally {
      release();
      if (roundLocks.get(key) === queued) {
        roundLocks.delete(key);
      }
    }
  }

  async function resolveReviewerRecipient(
    tenantId: string,
    projectId: string,
    filter?: PackageZipReviewerFilter,
  ): Promise<PackageReviewer | undefined> {
    if (filter === undefined) return undefined;
    const roundId = filter.roundId?.trim();
    const reviewerId = filter.reviewerId?.trim();
    if (
      roundId !== undefined &&
      roundId !== "" &&
      reviewerId !== undefined &&
      reviewerId !== ""
    ) {
      const round = await store.readRound(tenantId, projectId, roundId);
      const found = round?.reviewers.find((r) => r.id === reviewerId);
      if (found !== undefined) {
        return { name: found.name, persona: found.persona };
      }
    }
    if (reviewerId !== undefined && reviewerId !== "") {
      const rounds = await store.listRounds(tenantId, projectId);
      for (const round of rounds) {
        const found = round.reviewers.find((r) => r.id === reviewerId);
        if (found !== undefined) {
          return { name: found.name, persona: found.persona };
        }
      }
    }
    const reviewerName = filter.reviewerName?.trim();
    if (reviewerName !== undefined && reviewerName !== "") {
      return {
        name: reviewerName,
        persona: filter.persona === undefined ? "" : filter.persona.trim(),
      };
    }
    return undefined;
  }

  return {
    async packageZip(
      actor: Actor,
      projectId: string,
      version: number,
      filter?: PackageZipReviewerFilter,
    ) {
      await store.authorize(actor, projectId, "read");
      const pkg = await store.readPackage(actor, projectId, version);
      const reviewer = await resolveReviewerRecipient(
        actor.tenantId,
        projectId,
        filter,
      );
      const { filename, entries } = assembleApprovalPackage(pkg, reviewer);
      return { filename, archive: await zip(entries) };
    },

    async list(actor: Actor, projectId: string): Promise<ApprovalRoundList> {
      await store.authorize(actor, projectId, "read");
      const now = currentNow();
      const rows = await store.listRounds(actor.tenantId, projectId);
      const workspaceReviewers =
        store.listWorkspaceReviewers === undefined
          ? undefined
          : await store.listWorkspaceReviewers(actor.tenantId);
      return {
        rounds: rows.map((row) => serializeRound(row, now)),
        ...(workspaceReviewers === undefined ? {} : { workspaceReviewers }),
      };
    },

    async start(
      actor: Actor,
      projectId: string,
      raw: unknown,
    ): Promise<ApprovalRound> {
      const input = StartApprovalRound(raw);
      if (input instanceof type.errors) {
        throw new ProjectError(400, "invalid_approval_round", {
          issues: input.summary,
        });
      }
      await store.authorize(actor, projectId, "manage", true);
      const pkg = await store.readPackage(
        actor,
        projectId,
        input.packageVersion,
      );
      if (pkg.latestVersion !== pkg.version) {
        throw new ProjectError(409, "artifact_ref_stale", {
          artifactId: pkg.artifactId,
          version: input.packageVersion,
        });
      }
      await store.recordPackageApproval(actor, projectId, {
        artifactId: pkg.artifactId,
        version: pkg.version,
        sha256: pkg.sha256,
      });
      const toSaveToWorkspace = input.reviewers.filter(
        (reviewer) => reviewer.saveToWorkspace === true,
      );
      if (
        toSaveToWorkspace.length > 0 &&
        store.saveWorkspaceReviewers !== undefined
      ) {
        await store.saveWorkspaceReviewers(actor.tenantId, toSaveToWorkspace);
      }
      const now = currentNow();
      const expiresAt = new Date(now.getTime() + EXPIRY_MS[input.expiry]);
      const round: StoredApprovalRound = {
        roundId: crypto.randomUUID(),
        tenantId: actor.tenantId,
        projectId,
        artifactId: pkg.artifactId,
        packageVersion: pkg.version,
        packageSha256: pkg.sha256,
        startedBy: actor.principalId,
        expiry: input.expiry,
        createdAt: now,
        expiresAt,
        settledAt: null,
        reviewers: input.reviewers.map((reviewer) => ({
          id: crypto.randomUUID(),
          name: reviewer.name.trim(),
          persona: reviewer.persona.trim(),
          ...(reviewer.email === undefined
            ? {}
            : { email: reviewer.email.trim() }),
          ...(reviewer.goal === undefined || reviewer.goal.trim() === ""
            ? {}
            : { goal: reviewer.goal.trim() }),
        })),
        triage: [],
      };
      await store.insertRound(round);
      return serializeRound(round, now);
    },

    async recordDecision(
      actor: Actor,
      projectId: string,
      roundId: string,
      reviewerId: string,
      raw: unknown,
    ): Promise<ApprovalRound> {
      const input = RecordReviewerDecision(raw);
      if (input instanceof type.errors) {
        throw new ProjectError(400, "invalid_reviewer_decision", {
          issues: input.summary,
        });
      }
      await store.authorize(actor, projectId, "manage", true);
      return withRoundLock(
        actor.tenantId,
        projectId,
        roundId,
        async (round, save) => {
          if (!round) {
            throw new ProjectError(404, "approval_round_not_found", {
              roundId,
            });
          }
          if (round.settledAt !== null) {
            throw new ProjectError(409, "approval_round_settled", { roundId });
          }
          const now = currentNow();
          if (now.getTime() >= round.expiresAt.getTime()) {
            throw new ProjectError(409, "approval_round_expired", { roundId });
          }
          const index = round.reviewers.findIndex(
            (reviewer) => reviewer.id === reviewerId,
          );
          if (index === -1) {
            throw new ProjectError(404, "approval_reviewer_not_found", {
              roundId,
              reviewerId,
            });
          }
          const target = round.reviewers[index]!;
          const nextName =
            input.name !== undefined && input.name.trim() !== ""
              ? input.name.trim()
              : target.name;
          const nextPersona =
            input.persona !== undefined && input.persona.trim() !== ""
              ? input.persona.trim()
              : target.persona;
          let nextGoal: string | undefined = target.goal;
          if (input.goal !== undefined) {
            const trimmedGoal = input.goal.trim();
            if (trimmedGoal === "") {
              nextGoal = undefined;
            } else {
              nextGoal = trimmedGoal;
            }
          }
          if (
            input.outcome === undefined &&
            input.name === undefined &&
            input.persona === undefined &&
            input.goal === undefined
          ) {
            throw new ProjectError(400, "invalid_reviewer_decision");
          }
          const trimmedNote = input.note === undefined ? "" : input.note.trim();
          const decision: ReviewerDecision | undefined =
            input.outcome === undefined
              ? target.decision
              : {
                  outcome: input.outcome,
                  ...(trimmedNote === "" ? {} : { note: trimmedNote }),
                  slideNotes:
                    input.slideNotes === undefined ? [] : input.slideNotes,
                  decidedAt: now.toISOString(),
                };
          const updatedReviewer: StoredReviewer = {
            id: target.id,
            name: nextName,
            persona: nextPersona,
            ...(target.email === undefined ? {} : { email: target.email }),
            ...(nextGoal === undefined ? {} : { goal: nextGoal }),
            ...(decision === undefined ? {} : { decision }),
          };
          const updatedReviewers = [...round.reviewers];
          updatedReviewers[index] = updatedReviewer;
          const baseTriage =
            input.outcome === undefined
              ? round.triage
              : round.triage.filter(
                  (item) =>
                    item.reviewerId !== reviewerId || item.status !== "pending",
                );
          const retainedTriage = baseTriage.map((item) =>
            item.reviewerId === reviewerId
              ? {
                  ...item,
                  reviewerName: nextName,
                  persona: nextPersona,
                }
              : item,
          );
          const extractedTriage =
            input.outcome === undefined || decision === undefined
              ? []
              : extractTriageItemsForDecision(
                  round.roundId,
                  updatedReviewer,
                  decision,
                ).filter(
                  (item) =>
                    !retainedTriage.some(
                      (existing) =>
                        existing.reviewerId === item.reviewerId &&
                        existing.slide === item.slide &&
                        existing.text === item.text,
                    ),
                );
          const updatedRound: StoredApprovalRound = {
            ...round,
            reviewers: updatedReviewers,
            triage: [...retainedTriage, ...extractedTriage],
          };
          await save(updatedRound);
          return serializeRound(updatedRound, now);
        },
      );
    },

    async triageItem(
      actor: Actor,
      projectId: string,
      roundId: string,
      itemId: string,
      raw: unknown,
      mailRun?: (runId: string, content: string) => Promise<void>,
    ): Promise<ApprovalRound> {
      const input = TriageDecisionInput(raw);
      if (input instanceof type.errors) {
        throw new ProjectError(400, "invalid_triage_decision", {
          issues: input.summary,
        });
      }
      const trimmedReply = input.reply === undefined ? "" : input.reply.trim();
      if (input.action === "reply" && trimmedReply === "") {
        throw new ProjectError(400, "invalid_triage_decision");
      }
      await store.authorize(actor, projectId, "manage", true);
      return withRoundLock(
        actor.tenantId,
        projectId,
        roundId,
        async (round, save) => {
          if (!round) {
            throw new ProjectError(404, "approval_round_not_found", {
              roundId,
            });
          }
          const itemIndex = round.triage.findIndex(
            (item) => item.itemId === itemId,
          );
          if (itemIndex === -1) {
            throw new ProjectError(404, "triage_item_not_found", {
              roundId,
              itemId,
            });
          }
          const target = round.triage[itemIndex]!;
          if (target.status === "incorporated") {
            throw new ProjectError(409, "triage_item_already_incorporated", {
              roundId,
              itemId,
            });
          }
          let nextStatus: TriageItem["status"] = "dismissed";
          if (input.action === "incorporate") nextStatus = "incorporated";
          if (input.action === "reply") nextStatus = "replied";
          const updatedItem: TriageItem = {
            itemId: target.itemId,
            roundId: target.roundId,
            reviewerId: target.reviewerId,
            reviewerName: target.reviewerName,
            persona: target.persona,
            ...(target.slide === undefined ? {} : { slide: target.slide }),
            text: target.text,
            status: nextStatus,
            ...(input.action === "reply" ? { reply: trimmedReply } : {}),
          };
          const updatedTriage = [...round.triage];
          updatedTriage[itemIndex] = updatedItem;
          const updatedRound: StoredApprovalRound = {
            ...round,
            triage: updatedTriage,
          };
          if (input.action === "incorporate") {
            const coordinatorRunId =
              store.activeCoordinatorRunId === undefined
                ? undefined
                : await store.activeCoordinatorRunId(projectId);
            if (coordinatorRunId === undefined) {
              throw new ProjectError(409, "coordinator_not_running");
            }
            if (mailRun === undefined) {
              throw new ProjectError(503, "run_mail_unavailable");
            }
            let audience: string | undefined;
            try {
              const pkg = await store.readPackage(
                actor,
                projectId,
                round.packageVersion,
              );
              const bundle = parseApprovalPackageBundle(pkg.content);
              audience = bundle.manifest.audience;
            } catch (error) {
              audience = error instanceof Error ? undefined : undefined;
            }
            const reviewer = round.reviewers.find(
              (r) => r.id === target.reviewerId,
            );
            const decisionOutcome = reviewer?.decision?.outcome;
            await save(updatedRound);
            try {
              await mailRun(
                coordinatorRunId,
                incorporatedFeedbackMessage({
                  packageVersion: round.packageVersion,
                  ...(audience === undefined ? {} : { audience }),
                  reviewerName: target.reviewerName,
                  persona: target.persona,
                  ...(decisionOutcome === undefined
                    ? {}
                    : { decision: decisionOutcome }),
                  ...(target.slide === undefined
                    ? {}
                    : { slide: target.slide }),
                  text: target.text,
                }),
              );
            } catch (error) {
              await save(round);
              throw error;
            }
            return serializeRound(updatedRound, currentNow());
          }
          await save(updatedRound);
          return serializeRound(updatedRound, currentNow());
        },
      );
    },

    async settle(
      actor: Actor,
      projectId: string,
      roundId: string,
    ): Promise<ApprovalRound> {
      await store.authorize(actor, projectId, "manage", true);
      return withRoundLock(
        actor.tenantId,
        projectId,
        roundId,
        async (round, save) => {
          if (!round) {
            throw new ProjectError(404, "approval_round_not_found", {
              roundId,
            });
          }
          const now = currentNow();
          if (round.settledAt !== null) {
            return serializeRound(round, now);
          }
          const expired = now.getTime() >= round.expiresAt.getTime();
          const allDecided = round.reviewers.every(
            (reviewer) => reviewer.decision !== undefined,
          );
          if (!expired && !allDecided) {
            throw new ProjectError(409, "round_reviewers_pending", { roundId });
          }
          const settledRound: StoredApprovalRound = {
            ...round,
            settledAt: now,
          };
          await save(settledRound);
          return serializeRound(settledRound, now);
        },
      );
    },
  };
}

export function mountApprovalRoundRoutes(
  app: Hono<TenantEnv>,
  service: ApprovalRoundService,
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
      const { filename, archive } = await service.packageZip(
        actorOf(c),
        c.req.param("projectId"),
        version,
        {
          ...(roundId === undefined ? {} : { roundId }),
          ...(reviewerId === undefined ? {} : { reviewerId }),
          ...(reviewerName === undefined ? {} : { reviewerName }),
          ...(persona === undefined ? {} : { persona }),
        },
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
      return c.json(await service.list(actorOf(c), c.req.param("projectId")));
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
      return c.json(
        await service.start(
          actorOf(c),
          c.req.param("projectId"),
          await body(c),
        ),
      );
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
      return c.json(
        await service.recordDecision(
          actorOf(c),
          c.req.param("projectId"),
          c.req.param("roundId"),
          c.req.param("reviewerId"),
          await body(c),
        ),
      );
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
      return c.json(
        await service.settle(
          actorOf(c),
          c.req.param("projectId"),
          c.req.param("roundId"),
        ),
      );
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
      return c.json(
        await service.triageItem(
          current,
          c.req.param("projectId"),
          c.req.param("roundId"),
          c.req.param("itemId"),
          await body(c),
          (runId, content) =>
            mailRunAsCaller(c, nativeFetch, current.tenantId, runId, content),
        ),
      );
    },
  );
}
