import { expect, test } from "bun:test";
import { agentDirector } from "@corbits-builder/agent-runtime";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import { inputSchemaOf } from "@corbits-builder/plugin/tools";
import { CATALOG } from "../plugins/catalog.ts";
import {
  directorSpecs,
  promptVariants,
  type DirectorServices,
} from "./directors.ts";

// Building a director touches no service: they are reached only when a tool runs.
const services = {
  runs: {},
  access: {},
  delegation: {},
  credentials: {},
  workspaces: {},
  host: {},
  codingWorkspaces: { session: () => undefined },
  ssh: { allowPrivateAddresses: false },
} as unknown as DirectorServices;

test("there is a director for the coordinator and for every agent in the catalog", async () => {
  const { specs } = await directorSpecs(services, CATALOG);
  expect(specs).toHaveLength(CATALOG.agents.size + 1);
  expect(new Set(specs.map(({ ref }) => ref)).size).toBe(specs.length);
  expect(specs[0]?.ref).toBe("coordinator");
  for (const spec of specs) {
    expect(agentDirector(spec).ref).toBe(spec.ref);
    // A trimmed result's note names read_file, so every agent can follow it.
    expect(spec.tools.map(({ name }) => name)).toContain("read_file");
  }
  for (const spec of specs.slice(1)) {
    expect(spec.ref).toMatch(/^specialist\/[a-z0-9-]+\/[a-z0-9-]+$/);
    expect(spec.source).toBe(`role/${spec.role}`);
    expect(spec.tools.map(({ name }) => name)).toContain("report_blocked");
  }
});

test("every tool of every director is offered as a strict provider takes it", async () => {
  const { specs } = await directorSpecs(services, CATALOG);
  const refused: string[] = [];
  for (const spec of specs)
    for (const tool of spec.tools) {
      const where = `${spec.ref} ${tool.name}`;
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(tool.name))
        refused.push(`${where}: name`);
      const schema = inputSchemaOf(tool.input);
      if (schema.type !== "object") refused.push(`${where}: type`);
      if (typeof schema.properties !== "object")
        refused.push(`${where}: properties`);
    }
  expect(refused).toEqual([]);
});

test("the coordinator carries its fixed tools in its own order", async () => {
  const [coordinator] = (await directorSpecs(services, CATALOG)).specs;
  expect(coordinator?.tools.map(({ name }) => name)).toEqual([
    "discover",
    "execute",
    "runs",
    "plan",
    "question",
    "read_artifact",
    "read_file",
  ]);
  expect(coordinator?.onFailure).toBe("reply");
  expect(coordinator?.delegates).toBe(true);
});

test("a specialist that works in a workspace holds its reply on the workspace check", async () => {
  const { specs } = await directorSpecs(services, CATALOG);
  const coder = specs.find(({ role }) => role === "coder");
  expect(coder?.finish).toMatchObject({ checkBeforeDone: true });
});

test("prompt variants are picked by provider and model, then model, then provider", () => {
  const { prompts, promptVariant } = promptVariants("Default.", {
    "anthropic/claude-x": "Both.",
    "gpt-y": "Bare.",
  });
  expect(prompts).toEqual({
    default: "Default.",
    "anthropic/claude-x": "Both.",
    "gpt-y": "Bare.",
  });
  expect(promptVariant).toEqual([
    { kind: "anthropic", model: "claude-x", variant: "anthropic/claude-x" },
    { model: "gpt-y", variant: "gpt-y" },
    { kind: "gpt-y", variant: "gpt-y" },
  ]);
});

test("two agents whose handles come to one ref fail the boot", async () => {
  const agent = (name: string) => ({
    name,
    prompt: "Work.",
    role: {
      name: "worker",
      label: "Worker",
      model: "writer",
      limits: "document",
      tools: [],
      status: { working: "Working", done: "Done" },
      buildsFrom: [],
    },
    skills: {},
    files: null,
    workspace: null,
    inputs: null,
    tools: null,
    fileBeforeDone: false,
    presents: null,
    done: null,
    credentials: [],
    optional: [],
  });
  const plugin = (handle: string, name: string) => ({
    builder: { runs: "specialist", handle, agents: { [name]: {} } },
  });
  const catalog = {
    plugins: [plugin("dogs.walk", "walker"), plugin("dogs-walk", "walker-2")],
    choices: [],
    agents: new Map([
      ["walker", agent("walker")],
      ["walker-2", agent("walker-2")],
    ]),
    budgets: new Map([["document", { maxOutputTokens: 1000 }]]),
  } as unknown as Catalog;
  // Distinct agent names under one normalized handle are distinct refs; the same name is not.
  expect((await directorSpecs(services, catalog)).specs).toHaveLength(3);
  const clashing = {
    ...catalog,
    plugins: [plugin("dogs.walk", "walker"), plugin("dogs_walk", "Walker")],
    agents: new Map([
      ["walker", agent("walker")],
      ["Walker", agent("Walker")],
    ]),
  } as unknown as Catalog;
  await expect(directorSpecs(services, clashing)).rejects.toThrow(
    "specialist/dogs-walk/walker",
  );
});
