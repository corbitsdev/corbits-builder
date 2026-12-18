import type { Fact, Json, Shown } from "@corbits-builder/plugin";
import type { ScreenAction } from "@corbits-builder/plugin-host/plugins";
import { getLogger } from "@corbits-builder/log";
import {
  GateClosed,
  RunNotFound,
  type GateAnswer,
  type OpenGate,
  type RunControl,
} from "@corbits-builder/run-control";
import {
  agentAnswer,
  deliveredAnswer,
  type GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import {
  parseGateRefId,
  type GateRequest,
} from "@corbits-builder/schemas/gate";
import { answerRefusedText } from "../config/answers.ts";
import { errorMetadata } from "../request-error.ts";
import type { Caller } from "../lib/actor.ts";
import { RequestError } from "../http/errors.ts";
import { gateRequest, openGate } from "../runs/gates.ts";
import type { HubServices } from "../services.ts";
import type { GateClaims } from "./claims.ts";

const log = getLogger(["corbits-builder", "hub", "answers"]);

/**
 * What a screen's answer does in the project before the run takes it, each as the person who
 * answered. The hub's documents, values, settings and plan services carry them out.
 */
export interface ScreenEffects {
  /** Saves the project values the answer writes; a value equal to the one held is left as it is. */
  saveValues(
    caller: Caller,
    projectId: string,
    values: Readonly<Record<string, Json>>,
  ): Promise<void>;
  /** Records what the answer approves, among the facts the shown screen allows. */
  approve(
    caller: Caller,
    projectId: string,
    approves: readonly Shown[],
    allowed: readonly Fact[],
  ): Promise<void>;
  /** Sets the project preferences the answer names, over the project's others. */
  savePreferences(
    caller: Caller,
    projectId: string,
    chosen: Readonly<Record<string, string>>,
  ): Promise<void>;
  declineStep(
    caller: Caller,
    projectId: string,
    screen: ScreenAction,
  ): Promise<void>;
  settleStep(
    caller: Caller,
    projectId: string,
    screen: ScreenAction,
  ): Promise<void>;
  cancelSteps(
    caller: Caller,
    projectId: string,
    steps: readonly string[],
  ): Promise<void>;
}

export type AnswerDeps = {
  readonly runs: RunControl;
  readonly access: Pick<HubServices["access"], "actorFor" | "authorizeProject">;
  readonly coordinators: Pick<HubServices["coordinators"], "replaced">;
  readonly claims: GateClaims;
  /** The screens the project has installed. */
  readonly screens: (projectId: string) => Promise<readonly ScreenAction[]>;
  readonly effects: ScreenEffects;
};

export type Answer = (
  caller: Caller,
  projectId: string,
  gateRef: string,
  given: GivenQuestionAnswer,
) => Promise<void>;

const notOpen = (gateRef: string) =>
  new RequestError(409, "question_not_open", { gateRef });
const notFound = (gateRef: string) =>
  new RequestError(404, "question_not_found", { gateRef });

// An answer gate takes the person's answer as the call's result; a screen that re-runs its call
// (an approval gate) is approved by an output and declined by a reply, whose words the run reads.
function gateAnswerFor(
  gate: OpenGate,
  request: GateRequest,
  given: GivenQuestionAnswer,
): GateAnswer {
  if (gate.type === "answer") {
    const delivered = deliveredAnswer(given);
    return {
      content:
        request.kind === "question" && "answers" in delivered
          ? agentAnswer(request.questions, delivered)
          : delivered,
    };
  }
  if ("reply" in given) return { decision: "denied", reason: given.reply };
  return { decision: "approved" };
}

async function applyEffects(
  effects: ScreenEffects,
  caller: Caller,
  projectId: string,
  screen: ScreenAction,
  shown: unknown,
  answered: Extract<ReturnType<ScreenAction["answer"]>, { ok: true }>,
): Promise<void> {
  if (Object.keys(answered.values).length > 0)
    await effects.saveValues(caller, projectId, answered.values);
  if (answered.approves.length > 0)
    await effects.approve(
      caller,
      projectId,
      answered.approves,
      screen.returns(shown),
    );
  if (Object.keys(answered.preferences).length > 0)
    await effects.savePreferences(caller, projectId, answered.preferences);
  if (answered.declines) await effects.declineStep(caller, projectId, screen);
  // A declined step is already closed, so settling would mark the next open one.
  if (answered.settles && !answered.declines)
    await effects.settleStep(caller, projectId, screen);
  if (answered.cancels.length > 0)
    await effects.cancelSteps(caller, projectId, answered.cancels);
}

/**
 * The one way a person answers a question or a screen a run waits on: find the gate, check the
 * answer against the screen, claim the gate, apply what the answer does, then answer the gate.
 */
export function createAnswer(deps: AnswerDeps): Answer {
  return async (caller, projectId, gateRef, given) => {
    const ref = parseGateRefId(gateRef);
    if (ref === undefined) throw notFound(gateRef);
    if (!(await deps.access.authorizeProject(caller.id, projectId, "write")))
      throw new RequestError(403, "forbidden");
    const actor = await deps.access.actorFor(caller.id, caller.tenantId);
    let gates: OpenGate[];
    try {
      gates = await deps.runs.gates(actor, {
        runId: ref.runId,
        labels: { project: projectId },
      });
    } catch (error) {
      if (error instanceof RunNotFound) throw notFound(gateRef);
      throw error;
    }
    const gate = openGate(gates, ref);
    const request = gate === undefined ? undefined : gateRequest(gate);
    if (gate === undefined || request === undefined) throw notOpen(gateRef);
    // A replaced coordinator was cancelled, so an answer would change the project for a run that
    // never reads it.
    if (await deps.coordinators.replaced(projectId, ref.runId))
      throw notOpen(gateRef);
    if (request.kind === "tool-approval") throw notFound(gateRef);
    let screen: ScreenAction | undefined;
    let answered:
      | Extract<ReturnType<ScreenAction["answer"]>, { ok: true }>
      | undefined;
    if (request.kind === "screen") {
      screen = (await deps.screens(projectId)).find(
        (installed) =>
          installed.plugin === request.plugin &&
          installed.action === request.action,
      );
      if (screen === undefined)
        throw new RequestError(409, "screen_not_installed");
      if ("answers" in given) throw new RequestError(400, "invalid_answer");
      if ("output" in given) {
        const result = screen.answer(given.output, request.input);
        if (!result.ok)
          throw new RequestError(400, "answer_refused", {
            text: answerRefusedText(screen.name, result.refusal),
          });
        answered = result;
      }
    } else if ("output" in given) throw new RequestError(400, "invalid_answer");
    else if (request.kind === "question" && "answers" in given) {
      // An answer or a detail may name only a question the run asked.
      const asked = new Set(request.questions.map((question) => question.id));
      const named = [
        ...Object.keys(given.answers),
        ...("details" in given ? Object.keys(given.details) : []),
      ];
      if (named.some((id) => !asked.has(id)))
        throw new RequestError(400, "invalid_answer");
    }

    // A decision carries none of the screen's answer to the run, so the claim keeps it.
    const kept =
      request.kind === "screen" && gate.type === "approval" ? given : undefined;
    if (!(await deps.claims.claim(ref, caller.id, kept)))
      throw notOpen(gateRef);
    let step = "applying the answer";
    try {
      if (screen !== undefined && answered !== undefined)
        await applyEffects(
          deps.effects,
          caller,
          projectId,
          screen,
          request.kind === "screen" ? request.input : undefined,
          answered,
        );
      step = "delivering the answer";
      await deps.runs.answer(actor, ref, gateAnswerFor(gate, request, given));
    } catch (error) {
      const refused =
        error instanceof GateClosed || error instanceof RunNotFound;
      // A delivery that failed any other way, as on a dropped connection, may have reached the run,
      // so the claim and its kept answer stay; if the gate is still open, the claim expires.
      if (step === "applying the answer" || refused)
        await deps.claims.release(ref);
      log.error("Answer failed before its run took it", {
        projectId,
        gateRef,
        step,
        ...errorMetadata(error),
      });
      if (refused) throw notOpen(gateRef);
      throw error;
    }
  };
}
