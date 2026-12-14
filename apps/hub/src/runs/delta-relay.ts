import { type } from "arktype";
import type { Context } from "hono";
import type { Node } from "@corbits-builder/run-control";
import type { DeltaBus } from "./delta-bus.ts";

const ModelDelta = type({ type: "'text'", text: "string" })
  .or({ type: "'thinking'", thinking: "string" })
  .or({
    type: "'tool_call'",
    id: "string",
    name: "string",
    argumentsJson: "string",
  });

// worker-host's DeltaRelayBody, checked at the edge since it crosses the network.
const DeltaRelayBody = type({
  frames: type({
    runId: "string",
    intentId: "string",
    attempt: "number.integer >= 0",
    ordinal: "number.integer >= 0",
    deltas: ModelDelta.array(),
  }).array(),
});

const BEARER = /^Bearer (.+)$/u;

/**
 * `POST /internal/deltas/:runId`, for an external worker's live text. The worker token names
 * the worker, and only the worker that holds the run's lease may speak for it; the bus drops a
 * frame of a call whose outcome is already in the log. Live text is lossy, so a refused or malformed
 * batch is answered and forgotten.
 */
export function createDeltaRelay(deps: {
  readonly node: Pick<Node, "workerOf" | "leaseHolder">;
  readonly deltas: DeltaBus;
}) {
  return async (c: Context): Promise<Response> => {
    const runId = c.req.param("runId") ?? "";
    const token = BEARER.exec(c.req.header("authorization") ?? "")?.[1];
    const worker = token === undefined ? undefined : deps.node.workerOf(token);
    if (worker === undefined) return c.body(null, 401);
    if ((await deps.node.leaseHolder(runId)) !== worker)
      return c.body(null, 403);
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.body(null, 400);
    }
    const body = DeltaRelayBody(raw);
    if (body instanceof type.errors) return c.body(null, 400);
    for (const frame of body.frames)
      if (frame.runId === runId) deps.deltas.publish(frame);
    return c.body(null, 204);
  };
}
