import {
  aborted,
  failed,
  type Access,
} from "@corbits-experimental/core-protocol";
import type { ToolPolicy } from "./contract.ts";
import { runRefOf } from "@corbits-builder/agent-runtime";

export type AccessPortOptions = {
  readonly policy: ToolPolicy;
  onError(error: unknown, runId?: string): void;
};

const TOOL_ACTION = "tool:";

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Core's access port. It answers only `allow` or `ask`: refusals stay in the tool handlers, which
 * read current state. Every tool call goes to the policy, which knows the directors' tools and
 * allows one that declares nothing to ask; anything else (a module op) is allowed here. Nothing is
 * remembered between calls, so a grant or setting changed between two calls applies to the second.
 */
export function accessPort(options: AccessPortOptions): Access {
  const { policy, onError } = options;
  return {
    async decide(input, context, signal) {
      if (signal.aborted) return aborted();
      if (!input.action.startsWith(TOOL_ACTION)) {
        return { ok: true, output: { decision: "allow" } };
      }
      const name = input.action.slice(TOOL_ACTION.length);
      const fields: Fields = input.context ?? {};
      const callId =
        typeof fields["callId"] === "string" ? fields["callId"] : "";
      const args = isFields(fields["arguments"]) ? fields["arguments"] : {};
      const run = runRefOf(context);
      try {
        const verdict = await policy.decide(
          { run, call: { id: callId, name, arguments: { ...args } } },
          signal,
        );
        if (verdict.decision === "allow") {
          return { ok: true, output: { decision: "allow" } };
        }
        return {
          ok: true,
          output: {
            decision: "ask",
            request: verdict.request,
            ...(verdict.reason === undefined ? {} : { reason: verdict.reason }),
          },
        };
      } catch (error) {
        if (signal.aborted) return aborted();
        // The model reads this message when the call is refused, so it names no internals.
        onError(error, run.runId);
        return failed({
          code: "policy-unavailable",
          message: "the approval policy could not be read",
          retryable: false,
        });
      }
    },
  };
}
