import { type } from "arktype";
import { AskedPrompt } from "./conversation.ts";

/**
 * What a gate shows the person. `kind` is explicit so the web's lists, the approvals route and the
 * mappers branch on it, never on the gate's type or on which fields happen to be present.
 */
export const GateRequest = type({
  kind: "'question'",
  questions: AskedPrompt.array().atLeastLength(1),
})
  .or({
    kind: "'screen'",
    resume: "'result' | 'rerun'",
    plugin: "string",
    action: "string",
    input: "Record<string, unknown>",
  })
  .or({
    kind: "'tool-approval'",
    toolDefinition: {
      name: "string",
      description: "string",
      inputSchema: "Record<string, unknown>",
    },
    toolArguments: "Record<string, unknown>",
  });
export type GateRequest = typeof GateRequest.infer;

// Core's id alphabet. It has no `~`, so the separator below can never occur inside either half.
const ID = /^[A-Za-z0-9_-]{1,128}$/u;
const SEPARATOR = "~";

/** The id the web sends back for a gate: `<runId>~<gateId>`. */
export const gateRefId = (ref: { runId: string; gateId: string }): string =>
  `${ref.runId}${SEPARATOR}${ref.gateId}`;

export const parseGateRefId = (
  id: string,
): { runId: string; gateId: string } | undefined => {
  const parts = id.split(SEPARATOR);
  if (parts.length !== 2) return undefined;
  const [runId, gateId] = parts;
  if (runId === undefined || gateId === undefined) return undefined;
  if (!ID.test(runId) || !ID.test(gateId)) return undefined;
  return { runId, gateId };
};
