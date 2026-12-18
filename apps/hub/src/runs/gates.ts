// A gate as Builder reads it: the request it opened with, and what it asks the person.
import { type } from "arktype";
import type { GateRef, OpenGate } from "@corbits-builder/run-control";
import type { AskedQuestion } from "@corbits-builder/schemas/conversation";
import { GateRequest } from "@corbits-builder/schemas/gate";

/** The gate's request as Builder wrote it, or undefined for a gate that carries none it knows. */
export function gateRequest(
  gate: Pick<OpenGate, "request">,
): GateRequest | undefined {
  const request = GateRequest(gate.request);
  return request instanceof type.errors ? undefined : request;
}

/** The open gate the ref names, among a run's open gates. */
export const openGate = (
  gates: readonly OpenGate[],
  ref: GateRef,
): OpenGate | undefined =>
  gates.find((open) => open.runId === ref.runId && open.gateId === ref.gateId);

/** What the person is asked, for a gate that asks them something: a question or a screen. */
export function askedOf(
  request: GateRequest | undefined,
): AskedQuestion | undefined {
  if (request?.kind === "question") return { questions: request.questions };
  if (request?.kind === "screen")
    return {
      plugin: request.plugin,
      action: request.action,
      input: request.input,
    };
  return undefined;
}
