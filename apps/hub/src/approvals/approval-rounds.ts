import { type } from "arktype";
import { zip } from "@corbits/zip";
import {
  ApprovalRound,
  type ApprovalRoundList,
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

const LINE_BREAK = /\r?\n/;
const MAX_NOTE_BULLETS = 100;
const NUMBERED_BULLET = /^\d+[.)]\s+/;
const UNORDERED_BULLET = /^[-*•+]\s+/;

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
  // Saved as the person who shared, through the workspace's settings.
  saveWorkspaceReviewers?(
    actor: Actor,
    projectId: string,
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
  const view: ApprovalReviewer = {
    id: reviewer.id,
    name: reviewer.name,
    persona: reviewer.persona,
    state: deriveReviewerState(reviewer, expired),
  };
  if (reviewer.email !== undefined) view.email = reviewer.email;
  if (reviewer.goal !== undefined) view.goal = reviewer.goal;
  if (reviewer.decision !== undefined) view.decision = reviewer.decision;
  return view;
}

function serializeRound(round: StoredApprovalRound, now: Date): ApprovalRound {
  const status = deriveRoundStatus(round, now);
  const expired = now.getTime() >= round.expiresAt.getTime();
  const view: ApprovalRound = {
    roundId: round.roundId,
    projectId: round.projectId,
    artifactId: round.artifactId,
    packageVersion: round.packageVersion,
    packageSha256: round.packageSha256,
    expiry: round.expiry,
    status,
    createdAt: round.createdAt.toISOString(),
    expiresAt: round.expiresAt.toISOString(),
    reviewers: round.reviewers.map((reviewer) =>
      deriveReviewerView(reviewer, expired),
    ),
    triage: round.triage,
  };
  if (round.settledAt !== null) view.settledAt = round.settledAt.toISOString();
  return ApprovalRound.assert(view);
}

function splitNoteBullets(rawText: string): string[] {
  const bullets: string[] = [];
  for (const line of rawText.split(LINE_BREAK)) {
    const text = line
      .replace(UNORDERED_BULLET, "")
      .replace(NUMBERED_BULLET, "")
      .trim();
    if (text === "" || text.startsWith("#")) continue;
    bullets.push(text);
    if (bullets.length === MAX_NOTE_BULLETS) break;
  }
  return bullets;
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

function updateReviewer(
  reviewer: StoredReviewer,
  input: RecordReviewerDecision,
  now: Date,
): StoredReviewer {
  const updated: StoredReviewer = {
    id: reviewer.id,
    name: reviewer.name,
    persona: reviewer.persona,
  };
  if (reviewer.email !== undefined) updated.email = reviewer.email;
  if (reviewer.goal !== undefined) updated.goal = reviewer.goal;
  if (reviewer.decision !== undefined) updated.decision = reviewer.decision;
  if (input.name !== undefined && input.name.trim() !== "")
    updated.name = input.name.trim();
  if (input.persona !== undefined && input.persona.trim() !== "")
    updated.persona = input.persona.trim();
  if (input.goal !== undefined) {
    delete updated.goal;
    const goal = input.goal.trim();
    if (goal !== "") updated.goal = goal;
  }
  if (input.outcome === undefined) return updated;
  const decision: ReviewerDecision = {
    outcome: input.outcome,
    slideNotes: [],
    decidedAt: now.toISOString(),
  };
  if (input.note !== undefined && input.note.trim() !== "")
    decision.note = input.note.trim();
  if (input.slideNotes !== undefined) decision.slideNotes = input.slideNotes;
  updated.decision = decision;
  return updated;
}

function updateTriage(
  round: StoredApprovalRound,
  reviewer: StoredReviewer,
  input: RecordReviewerDecision,
): TriageItem[] {
  const retained: TriageItem[] = [];
  for (const item of round.triage) {
    if (item.reviewerId !== reviewer.id) {
      retained.push(item);
      continue;
    }
    if (input.outcome !== undefined && item.status === "pending") continue;
    retained.push({
      ...item,
      reviewerName: reviewer.name,
      persona: reviewer.persona,
    });
  }
  if (input.outcome === undefined || reviewer.decision === undefined)
    return retained;
  const extracted = extractTriageItemsForDecision(
    round.roundId,
    reviewer,
    reviewer.decision,
  );
  const added: TriageItem[] = [];
  for (const item of extracted) {
    if (
      retained.some(
        (existing) =>
          existing.reviewerId === item.reviewerId &&
          existing.slide === item.slide &&
          existing.text === item.text,
      )
    )
      continue;
    added.push(item);
  }
  return [...retained, ...added];
}

export function createApprovalRoundService(store: ApprovalRoundStore) {
  const roundLocks = new Map<string, Promise<unknown>>();

  function currentNow() {
    if (store.now === undefined) return new Date();
    return store.now();
  }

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
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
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
      let persona = "";
      if (filter.persona !== undefined) persona = filter.persona.trim();
      return {
        name: reviewerName,
        persona,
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

    // canStart is asked only once the person may read the project.
    async list(
      actor: Actor,
      projectId: string,
      canStart: () => Promise<boolean>,
    ): Promise<ApprovalRoundList> {
      await store.authorize(actor, projectId, "read");
      const now = currentNow();
      const rows = await store.listRounds(actor.tenantId, projectId);
      const listed: ApprovalRoundList = {
        rounds: rows.map((row) => serializeRound(row, now)),
        canStart: await canStart(),
      };
      if (store.listWorkspaceReviewers !== undefined)
        listed.workspaceReviewers = await store.listWorkspaceReviewers(
          actor.tenantId,
        );
      return listed;
    },

    async read(
      actor: Actor,
      projectId: string,
      roundId: string,
    ): Promise<ApprovalRound> {
      await store.authorize(actor, projectId, "read");
      const round = await store.readRound(actor.tenantId, projectId, roundId);
      if (round === undefined)
        throw new ProjectError(404, "approval_round_not_found", { roundId });
      return serializeRound(round, currentNow());
    },

    // A start given its round's id opens that round once: retried, it returns the round it opened.
    async start(
      actor: Actor,
      projectId: string,
      raw: unknown,
      openingId: string = crypto.randomUUID(),
    ): Promise<ApprovalRound> {
      const input = StartApprovalRound(raw);
      if (input instanceof type.errors) {
        throw new ProjectError(400, "invalid_approval_round", {
          issues: input.summary,
        });
      }
      await store.authorize(actor, projectId, "manage", true);
      const opened = await store.readRound(
        actor.tenantId,
        projectId,
        openingId,
      );
      if (opened !== undefined) return serializeRound(opened, currentNow());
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
        await store.saveWorkspaceReviewers(actor, projectId, toSaveToWorkspace);
      }
      const now = currentNow();
      const expiresAt = new Date(now.getTime() + EXPIRY_MS[input.expiry]);
      const reviewers: StoredReviewer[] = [];
      for (const entry of input.reviewers) {
        const reviewer: StoredReviewer = {
          id: crypto.randomUUID(),
          name: entry.name.trim(),
          persona: entry.persona.trim(),
        };
        if (entry.email !== undefined) reviewer.email = entry.email.trim();
        if (entry.goal !== undefined && entry.goal.trim() !== "") {
          reviewer.goal = entry.goal.trim();
        }
        reviewers.push(reviewer);
      }
      const round: StoredApprovalRound = {
        roundId: openingId,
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
        reviewers,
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
          const target = round.reviewers[index];
          if (target === undefined)
            throw new ProjectError(404, "approval_reviewer_not_found", {
              roundId,
              reviewerId,
            });
          if (
            input.outcome === undefined &&
            input.name === undefined &&
            input.persona === undefined &&
            input.goal === undefined
          ) {
            throw new ProjectError(400, "invalid_reviewer_decision");
          }
          const updatedReviewer = updateReviewer(target, input, now);
          const updatedReviewers = [...round.reviewers];
          updatedReviewers[index] = updatedReviewer;
          const updatedRound: StoredApprovalRound = {
            ...round,
            reviewers: updatedReviewers,
            triage: updateTriage(round, updatedReviewer, input),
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
      let trimmedReply = "";
      if (input.reply !== undefined) trimmedReply = input.reply.trim();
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
          const target = round.triage[itemIndex];
          if (target === undefined)
            throw new ProjectError(404, "triage_item_not_found", {
              roundId,
              itemId,
            });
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
            text: target.text,
            status: nextStatus,
          };
          if (target.slide !== undefined) updatedItem.slide = target.slide;
          if (input.action === "reply") updatedItem.reply = trimmedReply;
          const updatedTriage = [...round.triage];
          updatedTriage[itemIndex] = updatedItem;
          const updatedRound: StoredApprovalRound = {
            ...round,
            triage: updatedTriage,
          };
          if (input.action === "incorporate") {
            let coordinatorRunId: string | undefined;
            if (store.activeCoordinatorRunId !== undefined) {
              coordinatorRunId = await store.activeCoordinatorRunId(projectId);
            }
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
            } catch {
              // Missing package context must not prevent incorporating its recorded feedback.
            }
            const reviewer = round.reviewers.find(
              (r) => r.id === target.reviewerId,
            );
            const decisionOutcome = reviewer?.decision?.outcome;
            const feedback: Parameters<typeof incorporatedFeedbackMessage>[0] =
              {
                packageVersion: round.packageVersion,
                reviewerName: target.reviewerName,
                persona: target.persona,
                text: target.text,
              };
            if (audience !== undefined) feedback.audience = audience;
            if (decisionOutcome !== undefined)
              feedback.decision = decisionOutcome;
            if (target.slide !== undefined) feedback.slide = target.slide;
            await save(updatedRound);
            try {
              await mailRun(
                coordinatorRunId,
                incorporatedFeedbackMessage(feedback),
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
