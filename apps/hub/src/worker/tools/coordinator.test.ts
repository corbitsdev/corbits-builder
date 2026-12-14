import { expect, test } from "bun:test";
import {
  DELEGATION_DETAIL,
  type SpawnRequest,
} from "@corbits-builder/agent-runtime";
import type { Project } from "@corbits-builder/plugin-host/coordinator";
import type { PluginTool, ToolContext } from "@corbits-builder/plugin/tools";
import { coordinatorTools } from "./coordinator.ts";
import type { HostPorts, RunScope } from "./ports.ts";

const SCOPE = {
  run: {
    runId: "coordinator-run",
    directorRef: "coordinator",
    labels: { workspace: "tenant", project: "project" },
  },
  actor: { userId: "person", tenantId: "tenant" },
  projectId: "project",
  tenantId: "tenant",
} as unknown as RunScope;

// A project with nothing at work, where only facts hold; start admits every run it is asked for.
function fakeProject(facts: readonly string[] = []) {
  const started: { action: string; input: unknown }[] = [];
  const project = {
    appStarters: new Map(),
    state: async () => ({
      facts: new Set(facts),
      personFacts: new Set(),
      asksApprovals: true,
      checks: [],
      preferences: {},
      artifacts: [],
    }),
    values: async (names: readonly string[]) =>
      Object.fromEntries(names.map((name) => [name, null])),
    working: async () => [],
    heldBack: (runIds: string) => `Wait for ${runIds}.`,
    following: async () => [],
    setFollowing: async () => ({}),
    plan: async () => ({ steps: [] }),
    savePlan: async () => ({}),
    runs: async () => [],
    stop: async () => ({}),
    hasCredential: async () => false,
    workStanding: async () => ({ admitted: true as const }),
    check: async () => {
      throw new Error("no check runs here");
    },
    start: async (action: { action: string }, input: unknown) => {
      started.push({ action: action.action, input });
      const spawn: SpawnRequest = {
        childRunId: "child-1",
        ref: "specialist/analyst/analyst",
        content: "Work it out.",
        plugin: "analyst",
        action: action.action,
      };
      return {
        runs: [{ runId: spawn.childRunId }],
        notStarted: [],
        spawns: [spawn],
      };
    },
  };
  return { project: project as unknown as Project<SpawnRequest>, started };
}

function harness(project: Project<SpawnRequest>) {
  const ports = {
    projects: {
      coordinatorProject: () => project,
      discoverContext: async () => ({
        facts: [],
        personFacts: [],
        asksApprovals: true,
        checks: [],
        following: [],
        steps: [],
        values: {},
        plugins: {},
      }),
    },
  } as unknown as Pick<HostPorts, "projects">;
  const tools = coordinatorTools({ ports, scope: () => SCOPE });
  const named = (name: string) => {
    const tool = tools.find((each) => each.name === name);
    if (!tool) throw new Error(`no ${name} tool`);
    return tool as PluginTool<Record<string, unknown>>;
  };
  const context = {
    role: "coordinator",
    call: { id: "call-1", name: "execute" },
    signal: new AbortController().signal,
  } as unknown as ToolContext;
  return { named, context };
}

const analyse = {
  plugin: "analyst",
  action: "analyse",
  input: {
    instruction: "Work out what a dog-walking booking is worth in a year.",
    kind: "unit_economics",
    title: "Unit economics",
  },
};

test("execute starts the action and hands its spawns to the director in the result's detail", async () => {
  const { project, started } = fakeProject();
  const { named, context } = harness(project);
  const result = await named("execute").run(analyse, context);
  expect(started).toEqual([{ action: "analyse", input: analyse.input }]);
  expect(result).toMatchObject({
    detail: {
      [DELEGATION_DETAIL]: [
        expect.objectContaining({ childRunId: "child-1", plugin: "analyst" }),
      ],
    },
  });
});

test("execute refuses an unknown plugin and starts nothing", async () => {
  const { project, started } = fakeProject();
  const { named, context } = harness(project);
  const result = await named("execute").run(
    { plugin: "no-such-plugin", action: "anything", input: {} },
    context,
  );
  expect(result).toMatchObject({ isError: true });
  expect(started).toEqual([]);
});

test("execute's guard lets a call that needs nothing from the person run", async () => {
  const { project } = fakeProject();
  const { named, context } = harness(project);
  expect(await named("execute").guard?.(analyse, context)).toBe("allow");
});

test("a screen whose answer is the call's result holds the call on an answer gate, not before it runs", async () => {
  const { project, started } = fakeProject();
  const { named, context } = harness(project);
  const call = { plugin: "designer", action: "pick-fonts", input: {} };
  expect(await named("execute").guard?.(call, context)).toBe("allow");
  expect(await named("execute").run(call, context)).toEqual({
    pending: {
      kind: "screen",
      resume: "result",
      plugin: "designer",
      action: "pick-fonts",
      input: {},
    },
  });
  expect(started).toEqual([]);
});

test("every coordinator tool offers the model the schema plugin-host describes", () => {
  const { named } = harness(fakeProject().project);
  for (const name of ["discover", "execute", "runs", "plan"]) {
    const schema = named(name).input.toJsonSchema() as {
      type?: string;
      properties?: Record<string, { description?: string }>;
    };
    expect(schema.type).toBe("object");
    for (const field of Object.values(schema.properties ?? {}))
      expect(field.description).toMatch(/\S/);
  }
});
