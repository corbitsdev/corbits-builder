import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
import type { Role } from "@corbits-builder/plugin";
import type {
  PluginTool,
  ToolContext,
  ToolResult,
} from "@corbits-builder/plugin/tools";
import type { RunHub } from "@corbits-builder/plugin/run-hub";
import { accessRefused } from "@corbits-builder/schemas/check-detail";
import type { WorkflowAction } from "@corbits-builder/plugin-host/plugins";
import { RequestError } from "../../http/errors.ts";
import type { RunAuthority } from "../run-authority.ts";
import { reportBlockedTool } from "./blocked.ts";
import { specialistDocumentTools } from "./documents.ts";
import { inputFileTools } from "./input-files.ts";
import type { HostPorts, RunScope } from "./ports.ts";
import { questionTool } from "./question.ts";
import { numberedLines, savedResultTool } from "./saved-results.ts";
import { refused } from "./refusal.ts";
import { readSkillTool } from "./skills.ts";

const SCOPE = {
  run: {
    runId: "run-1",
    directorRef: "specialist/analyst/analyst",
    labels: { workspace: "tenant", project: "project" },
  },
  actor: { userId: "person", tenantId: "tenant" },
  projectId: "project",
  tenantId: "tenant",
} as unknown as RunScope;

const ANALYST: Role = {
  name: "analyst",
  label: "Analyst",
  model: "writer",
  limits: "document",
  tools: ["read_artifact", "write_artifact"],
  status: { working: "Working", done: "Done" },
  buildsFrom: [],
  filesDocuments: true,
} as unknown as Role;

const authority = (
  role: Role | undefined,
  writes: readonly string[] = [],
): RunAuthority => ({
  scope: SCOPE,
  role,
  row: { plugin: "analyst", action: "analyse" } as RunAuthority["row"],
  action: {
    plugin: "analyst",
    action: "analyse",
    builder: { writes },
  } as unknown as WorkflowAction,
});

function contextWith(
  hub: Partial<RunHub> = {},
  workspace?: string,
): ToolContext {
  return {
    role: "analyst",
    call: { id: "call-1", name: "tool" },
    signal: new AbortController().signal,
    hub: hub as RunHub,
    workspace,
    credentials: {
      http: async () => undefined,
      ssh: async () => undefined,
    },
  };
}

const run = (tool: PluginTool, input: unknown, context = contextWith()) => {
  const checked = tool.input(input);
  if (checked instanceof type.errors)
    throw new Error(`invalid input: ${checked.summary}`);
  return tool.run(checked, context);
};
const text = (result: ToolResult) =>
  typeof result === "string"
    ? result
    : "content" in result
      ? result.content
      : JSON.stringify(result);

const DOCUMENT = {
  kind: "unit_economics",
  title: "Unit economics",
  content: "## In short\n\n- A walk earns 4 dollars.\n\n## Numbers\n\nMore.",
};

function documentTools(written: unknown[], role: Role = ANALYST) {
  const ports = {
    documents: {
      file: async (_scope: RunScope, document: unknown) => {
        written.push(document);
        return { artifactId: "a1", version: written.length };
      },
    },
    values: {},
  } as unknown as Pick<HostPorts, "documents" | "values">;
  const tools = specialistDocumentTools(
    {
      ports,
      scope: () => SCOPE,
      authority: async () => authority(role),
    },
    role,
    null,
  );
  const named = (name: string) => {
    const tool = tools.find((each) => each.name === name);
    if (!tool) throw new Error(`no ${name}`);
    return tool;
  };
  return named;
}

test("write_artifact files a document once, and names the earlier version when sent the same again", async () => {
  const written: unknown[] = [];
  const write = documentTools(written)("write_artifact");
  expect(text(await run(write, DOCUMENT))).toContain('"version":1');
  expect(text(await run(write, DOCUMENT))).toMatch(/^unchanged: version 1/);
  expect(written).toHaveLength(1);
});

test("write_artifact files nothing without the summary a person approves from", async () => {
  const written: unknown[] = [];
  const write = documentTools(written)("write_artifact");
  const result = await run(write, { ...DOCUMENT, content: "## Numbers\n\nX." });
  expect(result).toMatchObject({ isError: true });
  expect(text(result)).toMatch(/^not_filed/);
  expect(written).toEqual([]);
});

test("a role that files no documents is refused a kind it does not file", async () => {
  const written: unknown[] = [];
  const reviewer = {
    ...ANALYST,
    filesDocuments: undefined,
    files: "review",
  } as unknown as Role;
  const write = documentTools(written, reviewer)("write_artifact");
  const result = await run(write, DOCUMENT);
  expect(result).toMatchObject({ isError: true });
  expect(text(result)).toContain("artifact_kind_not_filed");
  expect(written).toEqual([]);
});

test("the question tool holds the call on an answer gate with an id for each prompt", async () => {
  const result = await run(questionTool(), {
    questions: [
      {
        question: "Which pages should the app have?",
        header: "Pages",
        options: [{ label: "Walks", description: "The week's walks." }],
      },
      { question: "What is the app called?", header: "Name", options: [] },
    ],
  });
  expect(result).toMatchObject({
    pending: {
      kind: "question",
      questions: [
        { id: "q1", header: "Pages" },
        { id: "q2", header: "Name" },
      ],
    },
  });
});

test("the question tool describes each of its fields to the model", () => {
  const schema = questionTool().input.toJsonSchema() as {
    properties: {
      questions: {
        description: string;
        items: { properties: Record<string, { description?: string }> };
      };
    };
  };
  expect(schema.properties.questions.description).toMatch(/\S/);
  for (const field of ["question", "header", "options", "multiple", "custom"])
    expect(
      schema.properties.questions.items.properties[field]?.description,
    ).toMatch(/\S/);
});

test("read_skill reads a skill by its kind's name, in parts when long", async () => {
  const long = "x".repeat(8000) + "the end";
  const tool = readSkillTool({
    "build-plan": {
      "SKILL.md": "---\ndescription: Write a build plan.\n---\nSteps.",
      "reference.md": long,
    },
  });
  expect(tool.description).toContain("- build-plan: Write a build plan.");
  expect(text(await run(tool, { name: "build_plan" }))).toContain("Steps.");
  expect(
    text(
      await run(tool, { name: "build-plan", file: "reference.md", part: 2 }),
    ),
  ).toContain("the end\n[part 2 of 2, the end]");
  expect(await run(tool, { name: "missing" })).toMatchObject({ isError: true });
});

test("report_blocked only acknowledges; ending the run is the director's", async () => {
  const result = await run(reportBlockedTool(), {
    reason: "The registry refuses the package.",
    tried: "Installing it twice.",
  });
  expect(text(result)).toMatch(/^Recorded/);
});

test("read_file without a workspace reads a saved result with line numbers, and nothing else", async () => {
  const tool = savedResultTool();
  const keys: string[] = [];
  const context = contextWith({
    savedResult: async (key) => {
      keys.push(key);
      return key === "12-call-3" ? "one\ntwo\nthree" : undefined;
    },
  });
  expect(
    text(
      await run(tool, { path: "tool-output:///12-call-3", offset: 1 }, context),
    ),
  ).toBe(numberedLines("one\ntwo\nthree", 1));
  expect(
    await run(tool, { path: "tool-output://9-call-4" }, context),
  ).toMatchObject({ isError: true });
  expect(await run(tool, { path: "/etc/passwd" }, context)).toMatchObject({
    isError: true,
  });
  expect(keys).toEqual(["12-call-3", "9-call-4"]);
});

test("input files are the project's documents, read inside the inputs folder only", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "builder-inputs-"));
  try {
    await writeFile(join(workspace, "secret.txt"), "not an input");
    const ports = {
      documents: {
        list: async () => ({
          artifacts: [
            { artifactId: "a1", kind: "build_plan", title: "Build plan" },
            { artifactId: "a2", kind: "app", title: "App" },
          ],
        }),
        read: async (_scope: RunScope, target: string) => {
          if (target !== "a1") throw new RequestError(404, "not_found");
          return { kind: "build_plan", content: "Step one.\nStep two." };
        },
      },
    } as unknown as Pick<HostPorts, "documents">;
    const [read, search] = inputFileTools({ ports, scope: () => SCOPE });
    if (!read || !search) throw new Error("two input file tools");
    const context = contextWith({}, workspace);
    expect(text(await run(read, { path: "build_plan.md" }, context))).toContain(
      "Step two.",
    );
    expect(
      text(await run(read, { path: ".inputs/build_plan.md" }, context)),
    ).toContain("Step one.");
    expect(await run(read, { path: "../secret.txt" }, context)).toMatchObject({
      isError: true,
    });
    const missing = await run(read, { path: "app.md" }, context);
    expect(text(missing)).toContain("Available files: build_plan.md.");
    expect(text(await run(search, { pattern: "*.md" }, context))).toContain(
      "build_plan.md",
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a refusal for lost access is marked so, and any other refusal is not", () => {
  const detailOf = (error: RequestError) => {
    const result = refused("write_artifact", error);
    return typeof result === "object" && "detail" in result
      ? result.detail
      : undefined;
  };
  expect(accessRefused(detailOf(new RequestError(403, "forbidden")))).toBe(
    true,
  );
  expect(
    accessRefused(detailOf(new RequestError(403, "run_action_not_installed"))),
  ).toBe(true);
  expect(accessRefused(detailOf(new RequestError(401, "unauthorized")))).toBe(
    true,
  );
  expect(accessRefused(detailOf(new RequestError(403, "kind_not_filed")))).toBe(
    false,
  );
});
