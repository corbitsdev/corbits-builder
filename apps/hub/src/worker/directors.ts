// Every director the worker runs: the coordinator's, and one per agent a plugin declares, built
// from the catalog at boot. A director is the agent as data (prompt, tools, finish rules and
// wording); the model, with the output budget and effort it runs at, is bound per call, so nothing
// here names one.
import {
  directorRef,
  resumeHistory,
  type AgentDirectorSpec,
} from "@corbits-builder/agent-runtime";
import { coordinator } from "@corbits-builder/coordinator";
import type { PluginTool } from "@corbits-builder/plugin/tools";
import {
  hasDocumentTools,
  isSpecialist,
  type Agent,
  type Catalog,
} from "@corbits-builder/plugin-host/catalog";
import {
  codingTools,
  type CodingWorkspaces,
} from "../builds/coding-tool-dispatch.ts";
import {
  AGENT_WORDING,
  BRAKES,
  COMPACTION,
  MAX_HELD_REPLIES,
  TOOL_ROUND_LIMITS,
} from "../config/agents.ts";
import { COORDINATOR } from "../projects/coordinator-role.ts";
import { toolContexts, type ToolContextDeps } from "./tool-context.ts";
import { reportBlockedTool } from "./tools/blocked.ts";
import { coordinatorTools } from "./tools/coordinator.ts";
import {
  coordinatorDocumentTools,
  specialistDocumentTools,
} from "./tools/documents.ts";
import { inputFileTools } from "./tools/input-files.ts";
import { questionTool } from "./tools/question.ts";
import { savedResultTool } from "./tools/saved-results.ts";
import { readSkillTool } from "./tools/skills.ts";

/** What the directors' tools reach of the hub. */
export type DirectorServices = ToolContextDeps & {
  /** Where the workspace tools find a slot's open session. */
  readonly codingWorkspaces: CodingWorkspaces;
};

/**
 * A plugin's prompt variants as the director picks them: by provider and model, then model, then
 * provider, as a plugin's keys name them.
 */
export function promptVariants(
  prompt: string,
  variants: Agent["promptVariants"],
): Pick<AgentDirectorSpec, "prompts" | "promptVariant"> {
  const keys = Object.keys(variants ?? {});
  const paired = keys.flatMap((key) => {
    const at = key.indexOf("/");
    return at > 0
      ? [{ kind: key.slice(0, at), model: key.slice(at + 1), variant: key }]
      : [];
  });
  const bare = keys.filter((key) => !key.includes("/"));
  return {
    prompts: { ...variants, default: prompt },
    promptVariant: [
      ...paired,
      ...bare.map((key) => ({ model: key, variant: key })),
      ...bare.map((key) => ({ kind: key, variant: key })),
    ],
  };
}

/** The handle of the plugin that declares each agent, of every installed plugin. */
function agentHandles(catalog: Pick<Catalog, "plugins" | "choices">) {
  const handles = new Map<string, string>();
  for (const plugin of [
    ...catalog.plugins,
    ...catalog.choices.flatMap(({ others }) => others),
  ])
    if (isSpecialist(plugin))
      for (const agent of Object.keys(plugin.builder.agents))
        handles.set(agent, plugin.builder.handle);
  return handles;
}

// Two tools of one name would leave the model unable to say which it calls. A guard's screen, once
// answered, lets Core run the call without asking the policy again, so a tool with a guard cannot
// also ask for approval: the approval would never be asked.
function checked(ref: string, tools: readonly PluginTool[]) {
  const seen = new Set<string>();
  for (const { name, guard, approval } of tools) {
    if (seen.has(name))
      throw new Error(`${ref} carries two tools named ${name}`);
    if (guard !== undefined && approval === "ask")
      throw new Error(
        `${ref}'s tool ${name} has a guard and asks for approval`,
      );
    seen.add(name);
  }
  return tools;
}

/**
 * The resumed run's conversation from an earlier run's entries, trimmed as compaction trims it, for
 * a coordinator or specialist that picks up where an earlier one stopped.
 */
export const resumeConversation = (entries: readonly unknown[]) =>
  resumeHistory(entries, COMPACTION);

/**
 * The director ref of a plugin's agent. The delegation stamps it on each child it admits, so a hub
 * without an embedded worker names the director the worker registers.
 */
export const specialistRef = (plugin: string, agent: string): string =>
  directorRef("specialist", plugin, agent);

/**
 * Every director spec, the coordinator's first, then each agent of each installed plugin; and the
 * agent package each specialist's director runs, by ref.
 */
export async function directorSpecs(
  services: DirectorServices,
  catalog: Catalog,
): Promise<{
  readonly specs: AgentDirectorSpec[];
  readonly agents: ReadonlyMap<string, Agent>;
}> {
  const coordinatorContexts = toolContexts(services, {
    role: coordinator.role,
    declared: undefined,
    optional: [],
  });
  const toolDeps = {
    ports: services.host,
    scope: coordinatorContexts.scope,
    authority: coordinatorContexts.authority,
  };
  const coordinatorOffers = new Map<string, PluginTool>(
    [
      ...coordinatorTools(toolDeps),
      questionTool(),
      ...coordinatorDocumentTools(toolDeps),
      savedResultTool(),
    ].map((tool) => [tool.name, tool]),
  );
  const coordinatorRef = COORDINATOR.ref;
  const specs: AgentDirectorSpec[] = [
    {
      ref: coordinatorRef,
      role: coordinator.role,
      prompts: { default: coordinator.prompt },
      promptVariant: [],
      tools: checked(
        coordinatorRef,
        coordinator.tools.map((name) => {
          const tool = coordinatorOffers.get(name);
          if (tool === undefined)
            throw new Error(`the coordinator names ${name}, no host tool`);
          return coordinatorContexts.bound(tool);
        }),
      ),
      source: coordinator.source,
      conversation: coordinator.conversation,
      toolRoundLimit: TOOL_ROUND_LIMITS.coordinator,
      brakes: BRAKES,
      compaction: COMPACTION,
      onFailure: coordinator.onFailure,
      delegates: coordinator.delegates,
      wording: AGENT_WORDING,
      contextOf: coordinatorContexts.contextOf,
    },
  ];

  const handles = agentHandles(catalog);
  const refs = new Map<string, string>([[coordinatorRef, "the coordinator"]]);
  const agents = new Map<string, Agent>();
  for (const [name, agent] of catalog.agents) {
    const handle = handles.get(name);
    if (handle === undefined)
      throw new Error(`no installed plugin declares the agent ${name}`);
    const ref = specialistRef(handle, name);
    const other = refs.get(ref);
    if (other !== undefined)
      throw new Error(
        `${handle}'s agent ${name} has the ref ${ref}, as ${other} does`,
      );
    refs.set(ref, `${handle}'s agent ${name}`);
    agents.set(ref, agent);
    specs.push(specialistSpec(services, agent, ref));
  }
  return { specs, agents };
}

function specialistSpec(
  services: DirectorServices,
  agent: Agent,
  ref: string,
): AgentDirectorSpec {
  const { role, workspace } = agent;
  const contexts = toolContexts(services, {
    role: role.name,
    declared: role,
    optional: agent.optional,
  });
  const toolDeps = {
    ports: services.host,
    scope: contexts.scope,
    authority: contexts.authority,
  };
  const tools: PluginTool[] = [];
  if (hasDocumentTools(role))
    tools.push(...specialistDocumentTools(toolDeps, role, agent.files));
  if (workspace !== null) {
    tools.push(
      ...codingTools(services.codingWorkspaces, {
        role: role.name,
        workspace,
        inputs: agent.inputs ?? undefined,
      }),
    );
  }
  if (Object.keys(agent.skills).length > 0)
    tools.push(readSkillTool(agent.skills));
  // A trimmed result's note names read_file, so every agent has one: its input files', its
  // workspace's, else one that reads only saved results.
  if (role.tools.includes("input_files"))
    tools.push(...inputFileTools(toolDeps));
  else if (workspace === null) tools.push(savedResultTool());
  tools.push(reportBlockedTool());
  if (agent.tools !== null) tools.push(...agent.tools);
  const checkBeforeDone = workspace !== null;
  const done = agent.done?.checks ?? [];
  return {
    ref,
    role: role.name,
    ...promptVariants(agent.prompt, agent.promptVariants),
    tools: checked(
      ref,
      tools.map((tool) => contexts.bound(tool)),
    ),
    source: `role/${role.name}`,
    conversation: "single",
    toolRoundLimit: TOOL_ROUND_LIMITS.specialist,
    ...(checkBeforeDone || agent.fileBeforeDone || done.length > 0
      ? {
          finish: {
            checkBeforeDone,
            fileBeforeDone: agent.fileBeforeDone,
            done,
            maxHeldReplies: MAX_HELD_REPLIES,
          },
        }
      : {}),
    brakes: BRAKES,
    compaction: COMPACTION,
    onFailure: "fail",
    delegates: false,
    wording: AGENT_WORDING,
    contextOf: contexts.contextOf,
  };
}
