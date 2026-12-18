import type { Actor, GateRef, RunControl } from "@corbits-builder/run-control";
import type { AskedQuestion } from "@corbits-builder/schemas/conversation";
import { gateRefId, parseGateRefId } from "@corbits-builder/schemas/gate";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import { RequestError } from "../http/errors.ts";
import { askedOf, gateRequest } from "../runs/gates.ts";

type OpenProjectQuestion = {
  readonly gate: GateRef;
  /** The id the interface answers it by. */
  readonly gateRef: string;
  readonly asked: AskedQuestion;
  /** When the gate opened, in milliseconds since the epoch. */
  readonly at: number;
};

/**
 * Every question the project's runs wait on the person for, read with the actor's authority: a
 * question asked in words, or a screen.
 */
export async function openQuestions(
  runs: Pick<RunControl, "gates">,
  actor: Actor,
  projectId: string,
): Promise<OpenProjectQuestion[]> {
  const gates = await runs.gates(actor, { labels: { project: projectId } });
  return gates.flatMap((gate) => {
    const asked = askedOf(gateRequest(gate));
    if (asked === undefined) return [];
    const ref = { runId: gate.runId, gateId: gate.gateId };
    return [
      {
        gate: ref,
        gateRef: gateRefId(ref),
        asked,
        at: Date.parse(gate.openedAt),
      },
    ];
  });
}

/** The refusal of an answer to a question that is answered or closed. */
const questionClosed = (gateRef: string) =>
  new RequestError(409, "question_not_open", { gateRef });

/** The question a run is still waiting on, by the id the interface names it with. */
export async function openQuestion(
  runs: Pick<RunControl, "gates">,
  actor: Actor,
  projectId: string,
  gateRef: string,
): Promise<OpenProjectQuestion> {
  const ref = parseGateRefId(gateRef);
  if (ref === undefined)
    throw new RequestError(404, "question_not_found", { gateRef });
  const found = (await openQuestions(runs, actor, projectId)).find(
    ({ gate }) => gate.runId === ref.runId && gate.gateId === ref.gateId,
  );
  if (found === undefined) throw questionClosed(gateRef);
  return found;
}

/** The project's screen a question opened, or undefined for a question asked in words. */
export function screenOf(catalog: Catalog, asked: AskedQuestion) {
  if (!("plugin" in asked)) return undefined;
  const installed = catalog.screens.find(
    ({ plugin, action }) => plugin === asked.plugin && action === asked.action,
  );
  if (!installed) throw new RequestError(409, "screen_not_installed");
  return installed;
}
