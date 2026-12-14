import { type } from "arktype";
import type { RunEvent } from "@corbits-builder/run-control";
import {
  AgentQuestionAnswer,
  QuestionAnswer,
  answersById,
  type ConversationEvents,
  type ConversationQuestion,
} from "@corbits-builder/schemas/conversation";
import { gateRefId } from "@corbits-builder/schemas/gate";
import { askedOf, gateRequest } from "./gates.ts";

export type WireEvent = ConversationEvents["events"][number];

const wire = (
  seq: number,
  kind: string,
  at: string,
  fields: Record<string, unknown> = {},
): WireEvent => ({ seq, type: kind, body: { seq, type: kind, at, ...fields } });

/**
 * A run's events as the conversation's `events`, a pure fold of what the web reads of them: where
 * the run waits for the person's next message, that something reached the run since, and why it
 * failed. Questions and approvals are read from their own lists.
 */
export function wireEvents(events: readonly RunEvent[]): WireEvent[] {
  const out: WireEvent[] = [];
  for (const event of events) {
    const { seq, at } = event;
    switch (event.kind) {
      case "rested":
        out.push(wire(seq, "SignalAwaited", at, { parkKind: "input" }));
        break;
      case "message":
      case "gate-answered":
        out.push(wire(seq, "SignalReceived", at));
        break;
      case "ended":
        if (event.status === "failed")
          out.push(
            wire(seq, "RunFailed", at, {
              message: event.failure?.message ?? "",
            }),
          );
        break;
      default:
        break;
    }
  }
  return out;
}

const PromptAnswer = QuestionAnswer.exclude({ output: "unknown" });
const ScreenAnswer = QuestionAnswer.exclude({ answers: "unknown" });

/**
 * The questions one run asked the person, oldest first: open while its gate is, answered with what
 * the person gave when the run took it, closed when the run ended first. A screen that re-runs its
 * call is answered by a decision, which carries no answer: `kept` gives the one the hub kept.
 */
export function runQuestions(
  runId: string,
  events: readonly RunEvent[],
  kept: (gateId: string) => unknown = () => undefined,
): ConversationQuestion[] {
  const asked = new Map<string, ConversationQuestion>();
  for (const event of events) {
    if (event.kind === "gate-opened") {
      const question = askedOf(gateRequest(event.gate));
      if (question === undefined) continue;
      const gateRef = gateRefId({ runId, gateId: event.gate.gateId });
      asked.set(event.gate.gateId, {
        at: Date.parse(event.at),
        gateRef,
        asked: question,
        status: "open",
      } as ConversationQuestion);
      continue;
    }
    if (event.kind === "gate-answered") {
      const question = asked.get(event.gateId);
      if (question === undefined) continue;
      // A question's answer is logged as its agent read it; the person's list names it by ids.
      const read =
        "questions" in question.asked
          ? AgentQuestionAnswer(event.content)
          : undefined;
      const fits = ("plugin" in question.asked ? ScreenAnswer : PromptAnswer)(
        event.content === undefined
          ? kept(event.gateId)
          : read === undefined ||
              read instanceof type.errors ||
              !("questions" in question.asked)
            ? event.content
            : answersById(question.asked.questions, read),
      );
      asked.set(
        event.gateId,
        fits instanceof type.errors
          ? ({ ...question, status: "closed" } as ConversationQuestion)
          : ({
              ...question,
              status: "answered",
              answer: fits,
            } as ConversationQuestion),
      );
      continue;
    }
    if (event.kind === "ended")
      for (const [gateId, question] of asked)
        if (question.status === "open")
          asked.set(gateId, {
            ...question,
            status: "closed",
          } as ConversationQuestion);
  }
  return [...asked.values()];
}
