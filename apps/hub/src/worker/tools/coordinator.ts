// The coordinator's way to act: discover finds a plugin, execute starts a specialist's action, runs
// a check or opens a screen, runs lists and stops the runs it started, and plan keeps the project's
// plan. Each acts on the project through the coordinator's Project for the call.
import { type } from "arktype";
import { delegationDetail } from "@corbits-builder/agent-runtime";
import type { SpawnRequest } from "@corbits-builder/agent-runtime";
import {
  checkedDiscover,
  discoverFor,
  execute,
  executePause,
  INPUT_SCHEMAS,
  managePlan,
  manageRuns,
  type Project,
} from "@corbits-builder/plugin-host/coordinator";
import {
  DISCOVER_DYNAMIC_DESCRIPTION,
  EXECUTE_DESCRIPTION,
  PLAN_DESCRIPTION,
  RUNS_DESCRIPTION,
} from "@corbits-builder/plugin-host/text";
import {
  defineTool,
  type PluginTool,
  type ToolContext,
  type ToolResult,
} from "@corbits-builder/plugin/tools";
import { projectCatalog } from "../../plugins/catalog.ts";
import type { HostPorts, RunScope } from "./ports.ts";
import { refused } from "./refusal.ts";
import { offeredAs } from "./schema.ts";

// Every call is checked by plugin-host, whose refusals name the field that was wrong and what the
// tool takes; the type here only makes sure it is an object.
const Call = type("Record<string, unknown>");

export type CoordinatorToolDeps = {
  readonly ports: Pick<HostPorts, "projects">;
  scope(context: ToolContext): RunScope;
};

export function coordinatorTools(deps: CoordinatorToolDeps): PluginTool[] {
  const projectOf = (context: ToolContext): Project<SpawnRequest> =>
    deps.ports.projects.coordinatorProject(
      deps.scope(context),
      context.call.id,
    );
  // Every tool sees one plugin per handle: the one the person selected for the project.
  const catalogOf = (project: Project<SpawnRequest>) =>
    projectCatalog(project.values);
  const acting =
    (
      name: string,
      act: (
        input: Record<string, unknown>,
        context: ToolContext,
      ) => Promise<ToolResult>,
    ) =>
    async (input: Record<string, unknown>, context: ToolContext) => {
      try {
        context.signal.throwIfAborted();
        return await act(input, context);
      } catch (error) {
        if (context.signal.aborted) throw error;
        return refused(name, error);
      }
    };

  return [
    defineTool({
      name: "discover",
      description: DISCOVER_DYNAMIC_DESCRIPTION,
      input: offeredAs(Call, INPUT_SCHEMAS.discover),
      run: acting("discover", async (raw, context) => {
        const project = projectOf(context);
        const catalog = await catalogOf(project);
        const { input, error } = checkedDiscover(catalog.plugins, raw);
        if (!input) return { content: error, isError: true };
        const discovered = await deps.ports.projects.discoverContext(
          deps.scope(context),
        );
        return discoverFor(catalog, discovered, input);
      }),
    }),
    defineTool({
      name: "execute",
      description: EXECUTE_DESCRIPTION,
      input: offeredAs(Call, INPUT_SCHEMAS.execute),
      // A screen the person answers before the call runs, decided from the project as it is now.
      guard: async (raw, context) => {
        const project = projectOf(context);
        const pause = await executePause(
          await catalogOf(project),
          project,
          raw,
        );
        if (typeof pause !== "object" || pause.resume !== "rerun")
          return "allow";
        return {
          ask: {
            kind: "screen",
            resume: "rerun",
            plugin: pause.plugin,
            action: pause.action,
            input: pause.input,
          },
        };
      },
      run: acting("execute", async (raw, context) => {
        const project = projectOf(context);
        const catalog = await catalogOf(project);
        const pause = await executePause(catalog, project, raw);
        if (typeof pause === "string") return { content: pause, isError: true };
        // A screen whose answer is the call's result holds the call until the person answers it.
        if (pause?.resume === "result")
          return {
            pending: {
              kind: "screen",
              resume: "result",
              plugin: pause.plugin,
              action: pause.action,
              input: pause.input,
            },
          };
        const outcome = await execute(catalog, project, raw);
        const spawns = outcome.spawns ?? [];
        return {
          content: outcome.content,
          ...(spawns.length === 0 ? {} : { detail: delegationDetail(spawns) }),
          ...(outcome.isError === true ? { isError: true as const } : {}),
        };
      }),
    }),
    defineTool({
      name: "runs",
      description: RUNS_DESCRIPTION,
      input: offeredAs(Call, INPUT_SCHEMAS.runs),
      run: acting("runs", async (raw, context) =>
        manageRuns(projectOf(context), raw),
      ),
    }),
    defineTool({
      name: "plan",
      description: PLAN_DESCRIPTION,
      input: offeredAs(Call, INPUT_SCHEMAS.plan),
      run: acting("plan", async (raw, context) => {
        const project = projectOf(context);
        return managePlan(await catalogOf(project), project, raw);
      }),
    }),
  ] as PluginTool[];
}
