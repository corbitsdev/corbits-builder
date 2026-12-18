// The two layers around a Builder agent: the coordinator answers its own failures instead of
// ending, and starts the children an `execute` result names.
import { extend, type Layer } from "@corbits-experimental/core";
import {
  applyDecision,
  jsonRef,
  type Command,
  type Director,
  type RunState,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import type { AgentWording, SpawnRequest } from "../types.ts";
import { delegation } from "./modules.ts";
import { SpawnRequestShape } from "./shapes.ts";
import { causeAt } from "./seams.ts";

function openCalls(state: RunState): string[] {
  const entries = state.conversation;
  const at = entries.findLastIndex((entry) => entry.turn.role === "assistant");
  if (at === -1) return [];
  const answered = new Set(
    entries
      .slice(at + 1)
      .flatMap(({ turn }) => turn.content)
      .flatMap((block) => (block.type === "tool_result" ? [block.callId] : [])),
  );
  return entries[at]!.turn.content.flatMap((block) =>
    block.type === "tool_call" && !answered.has(block.id) ? [block.id] : [],
  );
}

const appended = (turn: Turn): Command => ({
  type: "append",
  event: { kind: "turn.appended", data: { turn } },
});

/**
 * Every `fail` of the wrapped agent becomes an assistant turn with the configured wording, so the
 * open run rests instead of ending. Calls the failure left unanswered get an error result first,
 * so the conversation stays one a provider takes.
 */
export function failureReply(
  director: Director,
  failures: AgentWording["failures"],
): Director {
  // The wording is part of the layer, so the hash changes with it.
  const layer: Layer & { readonly failures: AgentWording["failures"] } = {
    id: "failure_reply",
    failures,
    decide: ({ state, cause, inner }) => {
      const commands = inner();
      const failed = commands.find((command) => command.type === "fail");
      if (failed?.type !== "fail") return commands;
      const at = causeAt(cause);
      const rest = commands.filter((command) => command.type !== "fail");
      let after = state;
      for (const command of rest) {
        if (command.type === "append") {
          after = applyDecision(after, command.event, at);
        }
      }
      const { code = "default", message } = failed.error;
      const unanswered = openCalls(after).map((callId) =>
        appended({
          role: "user",
          content: [
            {
              type: "tool_result",
              callId,
              content: [{ type: "text", text: message }],
              isError: true,
            },
          ],
          at,
        }),
      );
      const text = failures[code] ?? failures["default"] ?? message;
      return [
        ...rest,
        ...unanswered,
        appended({ role: "assistant", content: [{ type: "text", text }], at }),
      ];
    },
  };
  return extend(director, layer);
}

/** The key `execute` puts its spawn requests under in a tool result's `detail`. */
export const DELEGATION_DETAIL = "delegation";
/** The `detail` of a tool result that starts `spawns`. */
export function delegationDetail(spawns: readonly SpawnRequest[]): {
  readonly [DELEGATION_DETAIL]: readonly SpawnRequest[];
} {
  return { [DELEGATION_DETAIL]: spawns };
}

const Settled = type({
  result: { "detail?": { [DELEGATION_DETAIL]: SpawnRequestShape.array() } },
});

/**
 * On an `execute` result whose `detail` carries spawn requests, starts each child the run does not
 * hold yet and records which plugin action it serves. A call run twice starts nothing twice,
 * because the child run ids are chosen before the spawn.
 */
export function delegating(director: Director): Director {
  return extend(director, {
    id: "delegation",
    modules: [delegation],
    decide: ({ state, cause, inner }) => {
      const commands = inner();
      if (
        cause.type !== "outcome" ||
        cause.event.kind !== "outcome.tools.run" ||
        !cause.event.data.result.ok
      ) {
        return commands;
      }
      const settled = Settled(cause.event.data.result.output);
      if (settled instanceof type.errors) return commands;
      const spawns = settled.result.detail?.[DELEGATION_DETAIL] ?? [];
      const started = new Set(Object.keys(state.children));
      const spawned: Command[] = [];
      for (const spawn of spawns) {
        if (started.has(spawn.childRunId)) continue;
        started.add(spawn.childRunId);
        const input = {
          content: spawn.content,
          ...(spawn.conversation === undefined
            ? {}
            : { conversation: spawn.conversation }),
        };
        spawned.push(
          {
            type: "append",
            event: {
              kind: "child.spawned",
              data: {
                childRunId: spawn.childRunId,
                directorRef: spawn.ref,
                input: jsonRef(input),
              },
            },
          },
          delegation.events.spawned.append({
            childRunId: spawn.childRunId,
            plugin: spawn.plugin,
            action: spawn.action,
            ...(spawn.presents === undefined
              ? {}
              : { presents: spawn.presents }),
            ...(spawn.concept === undefined ? {} : { concept: spawn.concept }),
          }),
        );
      }
      return [...commands, ...spawned];
    },
  });
}
