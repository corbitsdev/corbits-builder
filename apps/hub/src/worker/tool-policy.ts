// The approval policy declared with each tool: `guard` may hold a call on a screen, or
// `approval: "ask"` asks the person unless a standing grant or the project's setting allows it.
// Refusals are not decided here; a handler refuses from current state when it runs.
import type { AgentDirectorSpec } from "@corbits-builder/agent-runtime";
import { inputSchemaOf } from "@corbits-builder/plugin/tools";
import type { GateRequest } from "@corbits-builder/schemas/gate";
import type { PolicyVerdict, ToolPolicy } from "@corbits-builder/worker-host";
import { type } from "arktype";
import type { HubServices } from "../services.ts";
import { projectOf } from "../runs/labels.ts";

/** What the policy reads of a director: its tools, and how a tool's context is made for a call. */
export type PolicyDirector = Pick<
  AgentDirectorSpec,
  "ref" | "tools" | "contextOf"
>;

const ALLOW: PolicyVerdict = { decision: "allow" };

const ask = (request: GateRequest): PolicyVerdict => ({
  decision: "ask",
  request,
});

export function toolPolicy(options: {
  readonly directors: readonly PolicyDirector[];
  readonly approvals: Pick<HubServices["approvals"], "standing">;
}): ToolPolicy {
  const byRef = new Map(
    options.directors.map((director) => [director.ref, director]),
  );
  return {
    async decide({ run, call }, signal) {
      const director = byRef.get(run.directorRef);
      const tool = director?.tools.find(
        (candidate) => candidate.name === call.name,
      );
      if (director === undefined || tool === undefined) return ALLOW;
      if (tool.approval === undefined && tool.guard === undefined) return ALLOW;
      const input = tool.input(call.arguments);
      // Arguments the tool does not take are answered to the model as an error when the call runs;
      // there is nothing for a person to approve or a screen to show.
      if (input instanceof type.errors) return ALLOW;
      // A screen the guard shows runs the call once answered, without coming back here, so a tool
      // has a guard or an approval, never both (directorSpecs refuses one with both).
      if (tool.guard !== undefined) {
        const verdict = await tool.guard(
          input,
          director.contextOf({
            run,
            call: { id: call.id, name: call.name },
            signal,
          }),
        );
        if (verdict !== "allow") return ask(verdict.ask);
      }
      if (tool.approval !== "ask") return ALLOW;
      if (
        await options.approvals.standing(run.runId, projectOf(run), tool.name)
      )
        return ALLOW;
      return ask({
        kind: "tool-approval",
        toolDefinition: {
          name: tool.name,
          description: tool.description,
          inputSchema: inputSchemaOf(tool.input),
        },
        toolArguments: call.arguments,
      });
    },
  };
}
