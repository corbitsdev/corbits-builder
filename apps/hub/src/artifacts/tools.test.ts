import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import { WriterDocumentKind } from "@corbits-builder/schemas/artifact";
import {
  projectWorkspace,
  releaseProjectWorkspace,
} from "../builds/project-workspace.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { createArtifactTools, createWriterArtifactTools } from "./tools.ts";

const writer = CATALOG.role("writer");
if (!writer) throw new Error("writer_role_missing");

const deployment = {
  source: {
    kind: "asset" as const,
    assetId: "asset",
    package: { format: "tarball" as const },
  },
  entry: "entry",
  pin: "@corbits-builder/writer-native@1.0.0",
  sourceOfferingIds: ["offering"],
  defaultSourceOfferingId: "offering",
};

// The fields each writer's save takes.
const WRITER_FIELDS: Record<WriterDocumentKind, string[]> = {
  product_requirements: ["content", "kind", "openQuestions", "title"],
  build_plan: ["content", "kind", "openQuestions", "title"],
};
const DOC = "## In short\n\n- **Three apps** serve our area.";
const WRITER_KINDS = Object.keys(WRITER_FIELDS).map((kind) =>
  WriterDocumentKind.assert(kind),
);
// A provider that reads only top-level properties sees nothing to fill in a union and sends {}.
const FlatToolSchema = type({
  type: "'object'",
  additionalProperties: "false",
  properties: "Record<string, object>",
  "anyOf?": "never",
});

function harness(
  role: string,
  tools: ReturnType<typeof createArtifactTools>,
  // The run's folder, and the documents the hub holds by the path that reads each.
  reads: { toolCwd?: string; filed?: Record<string, object> } = {},
) {
  const written: unknown[] = [];
  const fetch = async (path: string, init: RequestInit) => {
    const filed = reads.filed?.[path.slice(path.lastIndexOf("/") + 1)];
    if (filed) return Response.json(filed);
    if (path === "/api/workflow-project-scope")
      return Response.json({
        tenantId: "tenant",
        projectId: "sb-project1",
        domain: "example.invalid",
        role,
        workflows: {
          "writer-product-requirements": deployment,
          "writer-build-plan": deployment,
          "writer-document": deployment,
          reviewer: deployment,
          coder: deployment,
          designer: deployment,
        },
        openNetwork: false,
        firstBuild: false,
        toolchains: { paths: [], dataDir: "/unused" },
        build: {
          assetDirectory: "/tmp",
          browserCli: "/tmp/browser",
          childPath: "/tmp/child.ts",
          dependencyRoots: ["/tmp"],
          ripgrepPath: "/tmp/rg",
          runtimeVersion: "1.0.0",
        },
      });
    if (path.endsWith("/run-values")) {
      const body = JSON.parse(String(init.body)) as unknown;
      written.push(body);
      return Response.json(body);
    }
    if (path.endsWith("/artifacts") && init.method === "POST") {
      const body = JSON.parse(String(init.body)) as { kind: string };
      written.push(body);
      return Response.json({
        artifact: {
          artifactId: "art-" + body.kind,
          kind: body.kind,
          version: written.length,
          sha256: "a".repeat(64),
        },
      });
    }
    return Response.json({ code: "unexpected_route" }, { status: 404 });
  };
  const capabilities = {
    resolve: () => ({ resolve: async () => ({ kind: "http", fetch }) }),
  } as unknown as RuntimeCapabilities;
  const instance = tools({ capabilities, toolCwd: reads.toolCwd } as never);
  return {
    definitions: instance.definitions,
    written,
    write: (args: Record<string, unknown>, name = "write_artifact") =>
      instance.run(
        { id: "call", name, arguments: args },
        new AbortController().signal,
      ),
  };
}

test("every role's artifact tool definitions declare top-level type: object", () => {
  const tools = [
    ...CATALOG.roles.map((role) =>
      harness(role.name, createArtifactTools(role)),
    ),
    ...WRITER_KINDS.map((kind) =>
      harness(writer.name, createWriterArtifactTools(writer, kind)),
    ),
  ];
  for (const tool of tools) {
    for (const definition of tool.definitions) {
      expect(
        (definition.inputSchema as { type?: unknown } | undefined)?.type,
      ).toBe("object");
    }
  }
});

test("each writer's write_artifact lists only its own fields, at the top level", () => {
  for (const [kind, fields] of Object.entries(WRITER_FIELDS)) {
    const tools = harness(
      writer.name,
      createWriterArtifactTools(writer, WriterDocumentKind.assert(kind)),
    );
    const [definition] = tools.definitions;
    const schema = FlatToolSchema.assert(definition?.inputSchema);
    expect(Object.keys(schema.properties).sort()).toEqual(fields);
  }
});

test("a writer files under the kind it was deployed for, with or without naming it", async () => {
  for (const kind of WRITER_KINDS) {
    const filing = harness(
      writer.name,
      createWriterArtifactTools(writer, kind),
    );
    const otherKind = await filing.write({
      kind: WRITER_KINDS.find((other) => other !== kind),
      title: "Doc",
      content: DOC,
    });
    expect(otherKind.content).toStartWith("invalid_arguments:");
    const empty = await filing.write({ title: "Doc", content: "" });
    expect(empty.content).toStartWith("invalid_arguments:");
    expect(filing.written).toHaveLength(0);

    await filing.write({ title: "Unnamed", content: DOC });
    await filing.write({ kind, title: "Named", content: DOC });
    expect(filing.written).toEqual([
      { kind, title: "Unnamed", content: DOC },
      { kind, title: "Named", content: DOC },
    ]);
  }
});

test("a document of any kind is filed only with a summary, and the writer is told how to add one", async () => {
  const filing = harness(writer.name, createArtifactTools(writer));
  const bare = await filing.write({
    kind: "user_manual",
    title: "Tonight user manual",
    content: "## Getting started\n\nOpen the app.",
  });
  expect(bare.isError).toBe(true);
  expect(bare.content).toContain("## In short");
  expect(filing.written).toHaveLength(0);

  const summarised = {
    kind: "user_manual",
    title: "Tonight user manual",
    content: `${DOC}\n\n## Getting started\n\nOpen the app.`,
  };
  await filing.write(summarised);
  expect(filing.written).toEqual([summarised]);
});

test("a code writer's read of the current design unpacks it into .builder, and its read of an earlier version leaves .builder as it is", async () => {
  const coder = CATALOG.role("coder");
  if (!coder) throw new Error("coder_role_missing");
  const dataDir = await mkdtemp(join(tmpdir(), "sb-artifact-tools-"));
  const before = process.env.SIDECAR_DATA_DIR;
  process.env.SIDECAR_DATA_DIR = dataDir;
  const run = join(dataDir, "run");
  const design = (version: number, text: string) => ({
    artifactId: "art-design",
    kind: "design",
    title: "Design",
    version,
    sha256: "a".repeat(64),
    filedAt: "2026-01-01T00:00:00.000Z",
    content: JSON.stringify({
      files: { "DESIGN.md": text, "designs/index.html": "<html></html>" },
    }),
  });
  const reading = harness(coder.name, createArtifactTools(coder), {
    toolCwd: run,
    filed: {
      design: design(2, "the current look"),
      "design?version=1": design(1, "the earlier look"),
    },
  });
  try {
    const current = await reading.write({ kind: "design" }, "read_artifact");
    const earlier = await reading.write(
      { kind: "design", version: 1 },
      "read_artifact",
    );

    expect(current.content).toContain("Version 2 of the design is unpacked");
    expect(earlier.content).toContain("the earlier look");
    expect(
      await readFile(
        join(projectWorkspace(dataDir, "sb-project1"), ".builder", "DESIGN.md"),
        "utf8",
      ),
    ).toBe("the current look");
  } finally {
    await releaseProjectWorkspace(run, false);
    if (before === undefined) delete process.env.SIDECAR_DATA_DIR;
    else process.env.SIDECAR_DATA_DIR = before;
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("report_values takes each value's name as a field, so a dotted name arrives as written", async () => {
  const coder = CATALOG.role("coder");
  if (!coder) throw new Error("coder_role_missing");
  const reporting = harness(coder.name, createArtifactTools(coder));
  const definition = reporting.definitions.find(
    ({ name }) => name === "report_values",
  );
  expect(
    Object.keys(FlatToolSchema.assert(definition?.inputSchema).properties),
  ).toEqual(["values"]);

  const keyed = await reporting.write(
    { "stack.checks": "bun test" },
    "report_values",
  );
  expect(keyed.isError).toBe(true);
  expect(reporting.written).toHaveLength(0);

  await reporting.write(
    {
      values: [
        { name: "stack.language", value: "Rust" },
        { name: "stack.checks", value: "cargo build\ncargo test" },
      ],
    },
    "report_values",
  );
  expect(reporting.written).toEqual([
    {
      values: {
        "stack.language": "Rust",
        "stack.checks": "cargo build\ncargo test",
      },
    },
  ]);
});

test("report_values never clears a value, and saves nothing of a call that tries", async () => {
  const coder = CATALOG.role("coder");
  if (!coder) throw new Error("coder_role_missing");
  const reporting = harness(coder.name, createArtifactTools(coder));
  const refused = await reporting.write(
    {
      values: [
        { name: "stack.language", value: "Rust" },
        { name: "stack.production", value: null },
      ],
    },
    "report_values",
  );
  expect(refused.isError).toBe(true);
  expect(refused.content).toContain("stack.production");
  expect(reporting.written).toHaveLength(0);
});

test("report_values is given only to a role an action starts to save values, so a writer has none", () => {
  const offers = (name: string) => {
    const role = CATALOG.role(name);
    if (!role) throw new Error(`${name}_role_missing`);
    return harness(role.name, createArtifactTools(role)).definitions.some(
      (definition) => definition.name === "report_values",
    );
  };
  expect(offers("coder")).toBe(true);
  expect(offers("worker")).toBe(true);
  expect(offers("writer")).toBe(false);
});
