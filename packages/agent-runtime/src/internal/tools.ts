// A PluginTool as the Core tool the worker's tools port runs. The handler builds the plugin's
// ToolContext for the call through the spec's `contextOf`, so credentials, the hub and the
// workspace are the worker's to supply.
import type {
  Tool,
  ToolAnswer,
  ToolUse,
} from "@corbits-experimental/core-adapter-kit";
import type { PortContext } from "@corbits-experimental/core-protocol";
import {
  inputSchemaOf,
  type PluginTool,
  type ToolResult,
} from "@corbits-builder/plugin/tools";
import { type } from "arktype";
import type { AgentDirectorSpec, RunRef } from "../types.ts";

/** The run a port call serves, as Builder names it to tools, module adapters and the worker's ports. */
export function runRefOf(context: PortContext): RunRef {
  return {
    runId: context.runId,
    directorRef: context.directorRef,
    labels: context.labels ?? {},
    ...(context.parentRunId === undefined
      ? {}
      : { parentRunId: context.parentRunId }),
    ...(context.principal === undefined
      ? {}
      : { principal: context.principal }),
  };
}

function answerOf(result: ToolResult): ToolAnswer {
  if (typeof result === "string") return result;
  if ("pending" in result) return { pending: { request: result.pending } };
  return {
    content: result.content,
    ...(result.detail === undefined ? {} : { detail: result.detail }),
    ...(result.isError === true ? { isError: true } : {}),
  };
}

export function coreTool(
  tool: PluginTool,
  contextOf: AgentDirectorSpec["contextOf"],
): Tool {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: inputSchemaOf(tool.input),
    handler: async (args: Record<string, unknown>, use: ToolUse) => {
      const input = tool.input(args);
      // The model can correct arguments that name the field they got wrong.
      if (input instanceof type.errors) {
        return {
          content: `arguments for ${tool.name}: ${input.summary}`,
          isError: true,
        };
      }
      const context = contextOf({
        run: runRefOf(use.context),
        call: { id: use.call.id, name: use.call.name },
        signal: use.signal,
      });
      return answerOf(await tool.run(input, context));
    },
  };
}
