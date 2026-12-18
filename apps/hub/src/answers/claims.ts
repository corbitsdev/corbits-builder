import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { GateRef } from "@corbits-builder/run-control";
import type { Database } from "../db/index.ts";
import { gateAnswer } from "../db/schema.ts";

/**
 * Who answers a gate first. Core refuses a second answer only after the first one's effects
 * ran, so the hub claims the gate before it applies any, and gives the claim back when the answer
 * fails before the run takes it. A claim keeps the answer a decision does not carry to the run.
 * A claim on a gate still open after CLAIM_HELD_MS is one whose answer never reached the run, as
 * when the hub stopped between the two, so the next answer takes it over.
 */
export interface GateClaims {
  claim(gate: GateRef, userId: string, kept?: unknown): Promise<boolean>;
  release(gate: GateRef): Promise<void>;
}

/** The answers claims kept for the gates of these runs, by run and gate id. */
export async function keptAnswers(
  db: Database,
  runIds: readonly string[],
): Promise<Map<string, unknown>> {
  if (runIds.length === 0) return new Map();
  const rows = await db.db
    .select({
      runId: gateAnswer.runId,
      gateId: gateAnswer.gateId,
      answer: gateAnswer.answer,
    })
    .from(gateAnswer)
    .where(
      and(inArray(gateAnswer.runId, [...runIds]), isNotNull(gateAnswer.answer)),
    );
  return new Map(
    rows.map((row) => [keptKey(row.runId, row.gateId), row.answer]),
  );
}

// Far longer than applying an answer's effects and delivering it take.
const CLAIM_HELD_MS = 5 * 60_000;

export const keptKey = (runId: string, gateId: string) => `${runId}~${gateId}`;

export function gateClaims(db: Database): GateClaims {
  return {
    async claim(gate, userId, kept) {
      const claimed = await db.db
        .insert(gateAnswer)
        .values({
          runId: gate.runId,
          gateId: gate.gateId,
          claimedByUserId: userId,
          ...(kept === undefined ? {} : { answer: kept }),
        })
        .onConflictDoUpdate({
          target: [gateAnswer.runId, gateAnswer.gateId],
          set: {
            claimedByUserId: userId,
            answer: kept ?? null,
            claimedAt: sql`now()`,
          },
          setWhere: lt(
            gateAnswer.claimedAt,
            sql`now() - make_interval(secs => ${CLAIM_HELD_MS / 1000})`,
          ),
        })
        .returning({ runId: gateAnswer.runId });
      return claimed.length > 0;
    },
    async release(gate) {
      await db.db
        .delete(gateAnswer)
        .where(
          and(
            eq(gateAnswer.runId, gate.runId),
            eq(gateAnswer.gateId, gate.gateId),
          ),
        );
    },
  };
}
