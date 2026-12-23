import { AskedQuestion } from "@corbits-builder/schemas/conversation";
import type { Event, GateView } from "@corbits-experimental/core-protocol";
import { type, type Type } from "arktype";
import type {
  ProjectEvent,
  Question,
  RemovalStep,
  Stamped,
} from "../projects/project-types.ts";
import {
  builderEvents,
  builderInputs,
  QuestionResumeShape,
  WorkOriginShape,
} from "./project-module.ts";

export type ProjectCoreWatchEvent =
  | { readonly kind: "waking"; readonly seq: number; readonly at: string }
  | { readonly kind: "settling"; readonly seq: number; readonly at: string }
  | { readonly kind: "records"; readonly seq: number; readonly at: string }
  | { readonly kind: "event"; readonly seq: number; readonly at: string };

const PROJECT_GATE_PREFIX = "project__";
const SETTLING_KINDS: ReadonlySet<string> = new Set([
  "builder:errorRecorded",
  "input.builder:stopTurn",
  "run.completed",
  "run.failed",
  "run.cancelled",
]);
const RECORD_INPUT_KINDS: ReadonlySet<string> = new Set([
  "input.builder:artifactFiled",
  "input.builder:artifactApproved",
  "input.builder:artifactRemoved",
  "input.builder:planSaved",
  "input.builder:followingSet",
  "input.builder:valuesSaved",
  "input.builder:ruleAdded",
  "input.builder:ruleRemoved",
  "input.builder:childSaved",
  "input.builder:removalStarted",
  "input.builder:preRemovalActionStarted",
  "input.builder:preRemovalChecked",
  "input.builder:removalCancelled",
]);
const EVENT_WATCH_KINDS: ReadonlySet<string> = new Set([
  "builder:assistantTurnRecorded",
  "builder:questionAnswered",
  "input.builder:shellRecorded",
  "input.builder:errorReported",
  "gate.opened",
  "gate.cleared",
]);
const ModuleEnvelope = type({ data: "unknown" });
const GateRequestShape = type({
  asked: AskedQuestion,
  "resume?": QuestionResumeShape,
  "origins?": WorkOriginShape.array(),
});

function parseModule<S extends Type>(
  event: Event,
  shape: S,
): S["infer"] | undefined {
  const env = ModuleEnvelope(event.data);
  if (env instanceof type.errors) return undefined;
  const parsed = shape(env.data);
  return parsed instanceof type.errors ? undefined : parsed;
}

function parseQuestionGate(
  gateId: string,
  rawRequest: unknown,
): Question | undefined {
  if (!gateId.startsWith(PROJECT_GATE_PREFIX)) return undefined;
  const req = GateRequestShape(rawRequest);
  if (req instanceof type.errors) return undefined;
  return {
    id: gateId.slice(PROJECT_GATE_PREFIX.length),
    asked: req.asked,
    ...(req.resume ? { resume: req.resume } : {}),
    ...(req.origins && req.origins.length > 0 ? { origins: req.origins } : {}),
  };
}

/** Projects Core's currently open project gates into typed Builder Questions. */
export function openQuestionsFromGates(gates: readonly GateView[]): Question[] {
  return gates.flatMap((g) => {
    const q = parseQuestionGate(g.gateId, g.request);
    return q ? [q] : [];
  });
}

/** True when a Core event settles an active coordinator waking turn. */
export function isTurnSettlingCoreEvent(event: Event): boolean {
  if (event.kind === "turn.appended") {
    return (
      event.data.turn.role === "assistant" &&
      !event.data.turn.content.some((b) => b.type === "tool_call")
    );
  }
  if (SETTLING_KINDS.has(event.kind)) return true;
  return (
    event.kind === "gate.opened" &&
    !event.data.gateId.startsWith(PROJECT_GATE_PREFIX)
  );
}

/** Classifies a Core run event for live session/SSE notifications. */
export function classifyCoreEvent(
  event: Event,
): ProjectCoreWatchEvent | undefined {
  const { kind, seq, at } = event;
  if (kind === "builder:userTurnRecorded") return { kind: "waking", seq, at };
  if (kind === "input.builder:noteRecorded") {
    const d = parseModule(event, builderInputs.noteRecorded);
    return { kind: d?.wakes ? "waking" : "event", seq, at };
  }
  if (isTurnSettlingCoreEvent(event)) return { kind: "settling", seq, at };
  if (RECORD_INPUT_KINDS.has(kind)) return { kind: "records", seq, at };
  if (EVENT_WATCH_KINDS.has(kind)) return { kind: "event", seq, at };
  return undefined;
}

type RemovalActions = Map<string, { plugin: string; action: string }>;

/** What an event did to the project's removal; a start notes the action of each of its blockers. */
function removalStep(
  event: Event,
  actions: RemovalActions,
): { step: RemovalStep; at: string } | undefined {
  switch (event.kind) {
    case "input.builder:removalStarted": {
      const d = parseModule(event, builderInputs.removalStarted);
      if (!d) return undefined;
      actions.clear();
      for (const { key, preRemovalAction } of d.blockers)
        if (preRemovalAction !== undefined) actions.set(key, preRemovalAction);
      return { step: { was: "started" }, at: d.at };
    }
    case "input.builder:preRemovalActionStarted": {
      const d = parseModule(event, builderInputs.preRemovalActionStarted);
      const action = d && actions.get(d.key);
      return action && { step: { was: "action", ...action }, at: d.at };
    }
    case "input.builder:preRemovalChecked": {
      const d = parseModule(event, builderInputs.preRemovalChecked);
      return (
        d && {
          step: {
            was: "checked",
            outcome: d.outcome,
            left: d.remaining.length,
          },
          at: d.at,
        }
      );
    }
    case "input.builder:removalCancelled": {
      const d = parseModule(event, builderInputs.removalCancelled);
      return d && { step: { was: "cancelled" }, at: d.at };
    }
    default:
      return undefined;
  }
}

/** Projects Core's durable event log for a project run into Builder's conversation log. */
export function projectCoreEvents(
  events: readonly Event[],
): Stamped<ProjectEvent>[] {
  const output: Stamped<ProjectEvent>[] = [];
  const activeWaking: number[] = [];
  let pendingNotes: number[] = [];
  const pendingWakingNotes: string[] = [];
  // The action of each blocker of the removal under way, by the blocker's key.
  const removalActions: RemovalActions = new Map();
  const push = (body: ProjectEvent, seq: number, at: string) =>
    output.push({ ...body, seq, at });
  const flush = (seq: number, at: string) => {
    for (const ofSeq of activeWaking)
      push({ type: "handled", of: ofSeq }, seq, at);
    activeWaking.length = 0;
    pendingWakingNotes.length = 0;
  };

  for (const event of events) {
    const { seq, at } = event;
    if (event.kind === "gate.opened") {
      const question = parseQuestionGate(event.data.gateId, event.data.request);
      if (question) push({ type: "question", question }, seq, at);
      else if (isTurnSettlingCoreEvent(event)) flush(seq, at);
      continue;
    }
    if (
      event.kind === "gate.cleared" &&
      event.data.gateId.startsWith(PROJECT_GATE_PREFIX)
    ) {
      const id = event.data.gateId.slice(PROJECT_GATE_PREFIX.length);
      push({ type: "question-withdrawn", id }, seq, at);
      continue;
    }
    if (event.kind === "builder:notesDelivered") {
      const d = parseModule(event, builderEvents.notesDelivered);
      if (!d) continue;
      pendingNotes = pendingNotes.filter((n) =>
        n <= d.throughSeq ? (activeWaking.push(n), false) : true,
      );
      continue;
    }
    if (event.kind === "builder:userTurnRecorded") {
      const d = parseModule(event, builderEvents.userTurnRecorded);
      if (!d) continue;
      if (d.source === "note") {
        const pendingIdx = pendingWakingNotes.indexOf(d.text);
        if (pendingIdx !== -1) {
          pendingWakingNotes.splice(pendingIdx, 1);
          continue;
        }
      }
      const origins =
        d.origins !== undefined && d.origins.length > 0
          ? { origins: d.origins }
          : {};
      push(
        d.source === "note"
          ? { type: "note", text: d.text, wakes: true, ...origins }
          : { type: "message", from: "person", text: d.text },
        seq,
        d.at,
      );
      activeWaking.push(seq);
      continue;
    }
    if (event.kind === "input.builder:noteRecorded") {
      const d = parseModule(event, builderInputs.noteRecorded);
      if (!d) continue;
      if (d.wakes) {
        const origins =
          d.origins !== undefined && d.origins.length > 0
            ? { origins: d.origins }
            : {};
        push(
          { type: "note", text: d.text, wakes: true, ...origins },
          seq,
          d.at,
        );
        activeWaking.push(seq);
        pendingWakingNotes.push(d.text);
      } else {
        push({ type: "note", text: d.text, wakes: false }, seq, d.at);
        pendingNotes.push(seq);
      }
      continue;
    }
    if (event.kind === "builder:assistantTurnRecorded") {
      const d = parseModule(event, builderEvents.assistantTurnRecorded);
      if (d)
        push({ type: "message", from: "builder", text: d.text }, seq, d.at);
      continue;
    }
    if (event.kind === "builder:questionAnswered") {
      const d = parseModule(event, builderEvents.questionAnswered);
      if (!d) continue;
      const idx = output.findLastIndex(
        (e) => e.type === "question-withdrawn" && e.id === d.questionId,
      );
      if (idx !== -1) output.splice(idx, 1);
      push({ type: "answer", id: d.questionId, answer: d.answer }, seq, d.at);
      continue;
    }
    if (event.kind === "input.builder:shellRecorded") {
      const d = parseModule(event, builderInputs.shellRecorded);
      if (!d) continue;
      push(
        d.status === "running"
          ? { type: "shell", id: d.id, command: d.command }
          : {
              type: "shell-done",
              id: d.id,
              output: d.output ?? "",
              code: d.code ?? 0,
            },
        seq,
        d.at,
      );
      continue;
    }
    const removal = removalStep(event, removalActions);
    if (removal) {
      push({ type: "removal", step: removal.step }, seq, removal.at);
      continue;
    }
    if (event.kind === "input.builder:errorReported") {
      const d = parseModule(event, builderInputs.errorReported);
      if (d) push({ type: "error", text: d.text }, seq, d.at);
      continue;
    }
    if (event.kind === "builder:errorRecorded") {
      const d = parseModule(event, builderEvents.errorRecorded);
      if (d) {
        const code = d.code.trim();
        push(
          {
            type: "error",
            ...(code !== "" ? { code } : {}),
            text: d.message,
          },
          seq,
          d.at,
        );
        flush(seq, d.at);
      }
      continue;
    }
    if (isTurnSettlingCoreEvent(event)) flush(seq, at);
  }
  return output;
}
