import { type } from "arktype";
import type {
  Actor,
  ConversationEntry,
  RunControl,
  RunEvent,
  RunRecord,
} from "@corbits-builder/run-control";
import {
  REPORT_BLOCKED_TOOL,
  RunBlock,
  type RunStep,
  type RunSteps,
} from "@corbits-builder/schemas/activity";
import {
  clippedTurnText,
  HUB_NOTE_LEAD,
  maxConversationTurns,
  type ConversationEvents,
  type ConversationQuestion,
  type ConversationTextTurn,
  type ConversationThread,
} from "@corbits-builder/schemas/conversation";
import { gateRefId } from "@corbits-builder/schemas/gate";
import { keptAnswers, keptKey } from "../answers/claims.ts";
import { declinedWords } from "../config/decline.ts";
import { withoutResumeContext } from "../config/resume.ts";
import type { Database } from "../db/index.ts";
import type { HubServices } from "../services.ts";
import { allEvents } from "./events.ts";
import { entryText, handedText, parsedObject, resultText } from "./content.ts";
import type { DeltaBus } from "./delta-bus.ts";
import { rolesOf } from "./run-roles.ts";
import { wireToolName } from "./tool-names.ts";
import { askedOf, gateRequest } from "./gates.ts";
import { runQuestions, wireEvents } from "./wire.ts";

// A result is kept to its end, as long as a command's report keeps of its output.
const RESULT_TAIL_CHARS = 4096;
const BLOCKED = "blocked";

/** What a user turn says that the person wrote, without what the hub composed around it. */
function personWords(entry: ConversationEntry): string | undefined {
  const raw = entryText(entry);
  if (raw === undefined) return undefined;
  const text: string | undefined = withoutResumeContext(raw.trim());
  return text === undefined || text.trim() === ""
    ? undefined
    : clippedTurnText(text);
}

/**
 * The person's thread in one coordinator run: the person's messages, the coordinator's words, the
 * words the person sent with a declined approval, and the hub's note of a child that failed or was
 * stopped, which the web shows as a notice. A completed child's note has no sender and is not
 * shown: its result is in the child's thread.
 */
export function runTurns(events: readonly RunEvent[]): ConversationTextTurn[] {
  const turns: ConversationTextTurn[] = [];
  const approvals = new Set<string>();
  // Ends of children that did not complete whose note is the next user turn with no sender.
  let endNotes = 0;
  for (const event of events) {
    if (event.kind === "child-ended") {
      if (event.status !== "completed") endNotes += 1;
      continue;
    }
    if (event.kind === "gate-opened") {
      if (gateRequest(event.gate)?.kind === "tool-approval")
        approvals.add(event.gate.gateId);
      continue;
    }
    if (event.kind === "gate-answered") {
      if (!approvals.has(event.gateId) || event.decision !== "denied") continue;
      const words = declinedWords(event.reason)?.trim();
      if (words !== undefined && words !== "")
        turns.push({
          role: "person",
          text: clippedTurnText(words),
          at: Date.parse(event.at),
        });
      continue;
    }
    if (event.kind !== "turn") continue;
    const { entry } = event;
    const at = Date.parse(entry.at);
    if (entry.role === "assistant") {
      const text = entryText(entry);
      if (text !== undefined)
        turns.push({ role: "assistant", text: clippedTurnText(text), at });
      continue;
    }
    if (entry.principal === undefined) {
      if (endNotes === 0) continue;
      endNotes -= 1;
      const note = entryText(entry);
      if (note?.startsWith(HUB_NOTE_LEAD) === true)
        turns.push({ role: "person", text: clippedTurnText(note), at });
      continue;
    }
    const text = personWords(entry);
    if (text !== undefined) turns.push({ role: "person", text, at });
  }
  return turns;
}

/**
 * One thread per child the run started: its assignment and, once it completed, its result. A child
 * that failed or was stopped has no result; the hub's note in the person's thread says why.
 */
export function runThreads(
  events: readonly RunEvent[],
  roles: ReadonlyMap<string, string>,
): ConversationThread[] {
  const threads = new Map<string, ConversationThread>();
  for (const event of events) {
    if (event.kind === "child-started") {
      const sender = roles.get(event.childRunId) ?? event.childRunId;
      const text = clippedTurnText(handedText(event.input).trim());
      threads.set(event.childRunId, {
        id: event.childRunId,
        participants: [sender],
        turns:
          text === ""
            ? []
            : [{ role: "assistant", text, at: Date.parse(event.at) }],
      });
      continue;
    }
    if (event.kind !== "child-ended" || event.status !== "completed") continue;
    const thread = threads.get(event.childRunId);
    if (thread === undefined) continue;
    const text = clippedTurnText(handedText(event.output).trim());
    if (text !== "")
      thread.turns.push({
        role: "participant",
        sender: thread.participants[0] ?? event.childRunId,
        text,
        at: Date.parse(event.at),
      });
  }
  return [...threads.values()].filter((thread) => thread.turns.length > 0);
}

export type ConversationDeps = {
  readonly db: Database;
  readonly runs: RunControl;
  readonly coordinators: Pick<
    HubServices["coordinators"],
    "active" | "history"
  >;
};

/**
 * The project's conversation as the web reads it: the active coordinator run's events,
 * the person's turns and the child threads of every coordinator run of the project, oldest first,
 * and every question asked of the person, with the open ones of the project's other runs.
 */
export async function readConversation(
  deps: ConversationDeps,
  actor: Actor,
  projectId: string,
): Promise<ConversationEvents> {
  const [history, active] = await Promise.all([
    deps.coordinators.history(projectId),
    deps.coordinators.active(projectId),
  ]);
  const ordered = [...history].sort(
    (left, right) => left.startedAt.getTime() - right.startedAt.getTime(),
  );
  const perRun = await Promise.all(
    ordered.map(async ({ runId }) => ({
      runId,
      events: await allEvents(deps.runs, actor, runId),
    })),
  );
  const children = perRun.flatMap(({ events }) =>
    events.flatMap((event) =>
      event.kind === "child-started" ? [event.childRunId] : [],
    ),
  );
  const [roles, gates, kept] = await Promise.all([
    rolesOf(deps.db, children),
    deps.runs.gates(actor, { labels: { project: projectId } }),
    // Only a gate answered by a decision has an answer the hub kept.
    keptAnswers(
      deps.db,
      perRun.flatMap(({ runId, events }) =>
        events.some(
          (event) =>
            event.kind === "gate-answered" && event.content === undefined,
        )
          ? [runId]
          : [],
      ),
    ),
  ]);
  const coordinatorRuns = new Set(ordered.map(({ runId }) => runId));
  // A coordinator run the project moved on from was cancelled when it did, so what it still asks is
  // closed before Core records its end.
  const questions: ConversationQuestion[] = perRun.flatMap(
    ({ runId, events }) =>
      runQuestions(runId, events, (gateId) =>
        kept.get(keptKey(runId, gateId)),
      ).map((question) =>
        runId !== active?.runId && question.status === "open"
          ? ({ ...question, status: "closed" } as ConversationQuestion)
          : question,
      ),
  );
  for (const gate of gates) {
    if (coordinatorRuns.has(gate.runId)) continue;
    const asked = askedOf(gateRequest(gate));
    if (asked === undefined) continue;
    questions.push({
      at: Date.parse(gate.openedAt),
      gateRef: gateRefId(gate),
      asked,
      status: "open",
    } as ConversationQuestion);
  }
  questions.sort((left, right) => left.at - right.at);
  const turns = perRun
    .flatMap(({ events }) => runTurns(events))
    .sort((left, right) => left.at - right.at)
    .slice(-maxConversationTurns);
  const threads = perRun.flatMap(({ events }) => runThreads(events, roles));
  // The open coordinator run is the conversation's before its first message starts it in Core,
  // with no events yet.
  const current = perRun.find(({ runId }) => runId === active?.runId);
  return {
    runId: active?.runId ?? null,
    events: current === undefined ? [] : wireEvents(current.events),
    turns,
    threads,
    questions,
  };
}

const RESTING_STATUS: Readonly<Record<RunRecord["status"], string>> = {
  pending: "pending",
  running: "running",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
};

/** Each call in a run's saved turns, in order, with when its turn was saved and its result's text. */
export function savedSteps(entries: readonly ConversationEntry[]): RunStep[] {
  const results = new Map<string, NonNullable<RunStep["result"]>>();
  for (const entry of entries)
    for (const block of entry.content)
      if (block.type === "tool_result")
        results.set(block.callId, {
          content: resultText(block.content).slice(-RESULT_TAIL_CHARS),
          isError: block.isError === true,
        });
  return entries.flatMap((entry) =>
    entry.content.flatMap((block): RunStep[] => {
      if (block.type !== "tool_call") return [];
      const step: RunStep = {
        callId: block.id,
        name: wireToolName(block.name),
        arguments: block.arguments,
        at: Date.parse(entry.at),
      };
      const result = results.get(block.id);
      if (result !== undefined) step.result = result;
      return [step];
    }),
  );
}

/** What a blocked run reported: the arguments of its last `report_blocked` call. */
function blockOf(entries: readonly ConversationEntry[]): RunBlock | undefined {
  for (const entry of [...entries].reverse())
    for (const block of [...entry.content].reverse()) {
      if (block.type !== "tool_call" || block.name !== REPORT_BLOCKED_TOOL)
        continue;
      const reported = RunBlock(block.arguments);
      return reported instanceof type.errors ? undefined : reported;
    }
  return undefined;
}

/**
 * Every call a run made: the saved ones from its conversation, then the calls the
 * model has finished streaming whose turn is not saved yet, with its status and failure.
 */
export async function readRunSteps(
  deps: {
    readonly runs: RunControl;
    readonly deltas: Pick<DeltaBus, "current">;
  },
  actor: Actor,
  runId: string,
): Promise<RunSteps> {
  const [record, entries] = await Promise.all([
    deps.runs.status(actor, runId),
    deps.runs.conversation(actor, runId),
  ]);
  const steps = savedSteps(entries);
  const known = new Set(steps.map((step) => step.callId));
  const now = Date.now();
  for (const partial of deps.deltas.current(runId))
    for (const call of partial.toolCalls) {
      if (!call.complete || known.has(call.id)) continue;
      const args = parsedObject(call.partialArguments);
      if (args === undefined) continue;
      known.add(call.id);
      steps.push({
        callId: call.id,
        name: wireToolName(call.name),
        arguments: args,
        at: now,
      });
    }
  const saved: RunSteps = { status: RESTING_STATUS[record.status], steps };
  const failure = record.failure;
  if (failure !== undefined && failure.message.trim() !== "")
    saved.error = failure.message;
  if (failure?.code === BLOCKED) {
    const blocked = blockOf(entries);
    if (blocked !== undefined) saved.blocked = blocked;
  }
  return saved;
}
