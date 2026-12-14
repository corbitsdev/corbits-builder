// The project's documents as a run reads and files them: read_artifact lists and reads, write_artifact
// files the next version of what the run writes, and report_values saves project values the run's
// action writes.
import { type, type Type } from "arktype";
import type { Role } from "@corbits-builder/plugin";
import {
  defineTool,
  type PluginTool,
  type ToolContext,
} from "@corbits-builder/plugin/tools";
import { offersReportValues } from "@corbits-builder/plugin-host/catalog";
import {
  AnyDocumentFields,
  ArtifactRead,
  WriterDocumentFields,
  type DocumentWrite,
  type WriterDocumentKind,
} from "@corbits-builder/schemas/artifact";
import { inShort } from "@corbits-builder/schemas/in-short";
import { stripApprovalPackageBinaries } from "../../artifacts/approval-package.ts";
import {
  DOCUMENT_WRITE_DESCRIPTION,
  emptyReportValues,
  invalidReportValues,
  NOT_FILED_WITHOUT_SUMMARY,
  privateReportValues,
  READ_ARTIFACT_DESCRIPTION,
  READ_ARTIFACT_FIELDS,
  REPORT_VALUES_DESCRIPTION,
  refusedReportValues,
  unchangedDocument,
  writerWriteDescription,
} from "../../config/tools.ts";
import { CATALOG } from "../../plugins/catalog.ts";
import { RequestError } from "../../http/errors.ts";
import {
  assertFiles,
  assertWrites,
  type RunAuthority,
} from "../run-authority.ts";
import type { HostPorts, RunScope } from "./ports.ts";
import { refused } from "./refusal.ts";
import { described, jsonSchema, offeredAs } from "./schema.ts";

// A long document sends agents re-reading until a brake stops them, so it is returned in parts
// that fit a tool result, escaped JSON and metadata included.
const PART_CHARS = 7000;
const ToolRead = ArtifactRead.merge({ "part?": "number.integer > 0" });

// A specialist saves what it learned of the project values its assignment lists. Each name is a
// field's value rather than a key: a model sent every dotted key, such as stack.checks, as
// stack_checks.
const ReportValues = type({
  "+": "reject",
  values: type({ "+": "reject", name: "string > 0", value: "unknown" })
    .array()
    .atLeastLength(1),
});

// Filing the same document again makes a new identical version each time until a brake stops the
// run; the earlier write is named instead. Kept per run and kind, the oldest dropped first.
const MAX_REMEMBERED = 1_000;

export type DocumentToolDeps = {
  readonly ports: Pick<HostPorts, "documents" | "values">;
  scope(context: ToolContext): RunScope;
  authority(context: ToolContext): Promise<RunAuthority>;
};

type Save = (raw: unknown) => typeof DocumentWrite.infer | type.errors;

// A writer deployed for one kind files its fields under that kind.
const savesAs =
  (kind: WriterDocumentKind): Save =>
  (raw) => {
    const fields = WriterDocumentFields[kind](raw);
    return fields instanceof type.errors ? fields : { ...fields, kind };
  };

function readTool(deps: DocumentToolDeps): PluginTool {
  return defineTool({
    name: "read_artifact",
    description: READ_ARTIFACT_DESCRIPTION,
    input: described(ToolRead, READ_ARTIFACT_FIELDS),
    run: async (input, context) => {
      try {
        const scope = deps.scope(context);
        const target = input.kind ?? input.artifactId;
        if (target === undefined)
          return JSON.stringify(await deps.ports.documents.list(scope));
        // The structured approaches repeat the document's prose for the person's side-by-side view
        // and would push a part past what a result holds.
        const { approaches: _, ...document } = await deps.ports.documents.read(
          scope,
          target,
          input.version,
        );
        const prepared =
          document.kind === "approval_package"
            ? {
                ...document,
                content: stripApprovalPackageBinaries(document.content),
              }
            : document;
        const parts = Math.max(
          1,
          Math.ceil(prepared.content.length / PART_CHARS),
        );
        if (parts === 1) return JSON.stringify(prepared);
        const part = Math.min(input.part ?? 1, parts);
        return JSON.stringify({
          ...prepared,
          part,
          parts,
          content: prepared.content.slice(
            (part - 1) * PART_CHARS,
            part * PART_CHARS,
          ),
        });
      } catch (error) {
        if (context.signal.aborted) throw error;
        return refused("read_artifact", error, "artifact_api_refused");
      }
    },
  }) as PluginTool;
}

function writeTool(
  deps: DocumentToolDeps,
  description: string,
  input: Type<Record<string, unknown>>,
  save: Save,
): PluginTool {
  const written = new Map<string, { body: string; version: number }>();
  return defineTool({
    name: "write_artifact",
    description,
    input,
    run: async (raw, context) => {
      const fields = save(raw);
      if (fields instanceof type.errors)
        return {
          content: `invalid_arguments: ${fields.summary}`,
          isError: true,
        };
      if (inShort(fields.content) === undefined)
        return { content: NOT_FILED_WITHOUT_SUMMARY, isError: true };
      try {
        const authority = await deps.authority(context);
        assertFiles(authority, fields.kind);
        const key = `${authority.scope.run.runId}\u0000${fields.kind}`;
        const body = JSON.stringify(fields);
        const earlier = written.get(key);
        if (earlier?.body === body)
          return unchangedDocument(fields.kind, earlier.version);
        const filed = await deps.ports.documents.file(authority.scope, fields);
        written.delete(key);
        written.set(key, { body, version: filed.version });
        if (written.size > MAX_REMEMBERED) {
          const [oldest] = written.keys();
          if (oldest !== undefined) written.delete(oldest);
        }
        return JSON.stringify(filed);
      } catch (error) {
        if (context.signal.aborted) throw error;
        return refused("write_artifact", error, "artifact_api_refused");
      }
    },
  }) as PluginTool;
}

// Every argument is checked by the save that knows the kind; the type here takes any object.
const Fields = type("Record<string, unknown>");

function reportValuesTool(deps: DocumentToolDeps): PluginTool {
  return defineTool({
    name: "report_values",
    description: REPORT_VALUES_DESCRIPTION,
    input: offeredAs(Fields, jsonSchema(ReportValues)),
    run: async (raw, context) => {
      const input = ReportValues(raw);
      if (input instanceof type.errors)
        return { content: invalidReportValues(input.summary), isError: true };
      // A private value only the person or the plugin's own tools save.
      const hidden = input.values
        .map(({ name }) => name)
        .filter((name) => CATALOG.values.get(name)?.private);
      if (hidden.length > 0)
        return { content: privateReportValues(hidden), isError: true };
      // A model reports only what it learned; clearing a value is for a plugin's tool, when what it
      // recorded is gone.
      const cleared = input.values
        .filter(({ value }) => value === null)
        .map(({ name }) => name);
      if (cleared.length > 0)
        return { content: emptyReportValues(cleared), isError: true };
      const values = Object.fromEntries(
        input.values.map(({ name, value }) => [name, value]),
      );
      try {
        const authority = await deps.authority(context);
        assertWrites(authority, Object.keys(values));
        return JSON.stringify({
          values: await deps.ports.values.save(authority.scope, values),
        });
      } catch (error) {
        if (context.signal.aborted) throw error;
        if (
          error instanceof RequestError &&
          (error.status === 400 || error.status === 403)
        ) {
          const hint = error.details["hint"];
          return {
            content: refusedReportValues(
              error.code,
              error.issues ?? [],
              typeof hint === "string" ? hint : undefined,
            ),
            isError: true,
          };
        }
        return refused("report_values", error, "artifact_api_refused");
      }
    },
  }) as PluginTool;
}

/** The coordinator reads the project's documents; it files none. */
export const coordinatorDocumentTools = (deps: DocumentToolDeps) => [
  readTool(deps),
];

/**
 * A specialist's document tools, as its role names them: write_artifact files the one kind a writer
 * is deployed for, or any kind its task names; read_artifact reads the project; report_values is
 * offered only to a role an action starts to save project values.
 */
export function specialistDocumentTools(
  deps: DocumentToolDeps,
  role: Role,
  files: WriterDocumentKind | null,
): PluginTool[] {
  const tools: PluginTool[] = [];
  if (files !== null) {
    tools.push(
      writeTool(
        deps,
        writerWriteDescription(files),
        offeredAs(Fields, jsonSchema(WriterDocumentFields[files])),
        savesAs(files),
      ),
      readTool(deps),
    );
  } else {
    if (role.tools.includes("write_artifact"))
      tools.push(
        writeTool(
          deps,
          DOCUMENT_WRITE_DESCRIPTION,
          offeredAs(Fields, jsonSchema(AnyDocumentFields)),
          AnyDocumentFields,
        ),
      );
    if (role.tools.includes("read_artifact")) tools.push(readTool(deps));
  }
  if (offersReportValues(CATALOG, role.name))
    tools.push(reportValuesTool(deps));
  return tools;
}
