// A role that reads the project's documents as files: each filed document is written into its
// workspace's inputs folder on first use, and read_file and search_files read only that folder, or
// a saved tool result.
import { mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { savedResultKey } from "@corbits-builder/schemas/saved-result";
import { type } from "arktype";
import {
  defineTool,
  type PluginTool,
  type ToolContext,
  type ToolResult,
} from "@corbits-builder/plugin/tools";
import { INPUTS_DIRECTORY } from "@corbits-builder/schemas/app-files";
import {
  DesignBundle,
  MATERIAL_KIND,
  isDocumentKind,
} from "@corbits-builder/schemas/artifact";
import { workspaceTools } from "@corbits-builder/workspace-tools";
import { inputFileName } from "../../config/inputs.ts";
import {
  INPUT_PATH_REFUSED,
  INPUT_READ_DESCRIPTION,
  INPUT_SEARCH_DESCRIPTION,
  missingInputFile,
} from "../../config/tools.ts";
import type { HostPorts, RunScope } from "./ports.ts";
import { refused } from "./refusal.ts";
import { offeredAs } from "./schema.ts";
import { readSaved, ReadSaved } from "./saved-results.ts";

// A design is its DESIGN.md and its screens' names; the screens are for the designer's tools.
function sourceText(document: { kind: string; content: string }): string {
  if (document.kind !== "design") return document.content;
  const { files } = DesignBundle.assert(JSON.parse(document.content));
  const screens = Object.keys(files).filter((path) =>
    path.startsWith("designs/"),
  );
  return `${files["DESIGN.md"] ?? ""}\n\nScreens: ${screens.join(", ")}`;
}

const isInside = (root: string, target: string) => {
  const location = relative(root, target);
  return (
    location !== ".." &&
    !location.startsWith(`..${sep}`) &&
    !isAbsolute(location)
  );
};

type Located =
  | { kind: "ok"; path: string }
  | { kind: "outside" }
  | { kind: "missing"; available: string[] };

async function locate(inputs: string, requested: string): Promise<Located> {
  if (!isInside(inputs, requested)) return { kind: "outside" };
  let target: string;
  try {
    target = await realpath(requested);
  } catch (error) {
    // Any failure but a missing file (ENOTDIR, ELOOP) is refused, so no host path is answered.
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      return { kind: "outside" };
    const entries = await readdir(inputs).catch(() => []);
    return { kind: "missing", available: entries.sort() };
  }
  const realInputs = await realpath(inputs).catch(() => undefined);
  if (realInputs === undefined || !isInside(realInputs, target))
    return { kind: "outside" };
  return { kind: "ok", path: target };
}

export type InputFileDeps = {
  readonly ports: Pick<HostPorts, "documents">;
  scope(context: ToolContext): RunScope;
};

// A worker serves few runs at a time, so the oldest runs' entries are dropped.
const MAX_PLACED = 1_000;

const Search = type({ "+": "ignore", pattern: "string > 0" });

export function inputFileTools(deps: InputFileDeps): PluginTool[] {
  // Written once per run, the first time it reads: a later run of the role in the same slot reads
  // the documents as they stand when it starts, not as an earlier run left them.
  const placed = new Map<string, Promise<void>>();
  const place = (workspace: string, scope: RunScope) => {
    const { runId } = scope.run;
    let done = placed.get(runId);
    if (done === undefined) {
      done = (async () => {
        try {
          await write(workspace, scope);
        } catch (error) {
          // Documents that failed to be written are written again on the next read.
          placed.delete(runId);
          throw error;
        }
      })();
      placed.set(runId, done);
      if (placed.size > MAX_PLACED) {
        const [oldest] = placed.keys();
        if (oldest !== undefined) placed.delete(oldest);
      }
    }
    return done;
  };
  const write = async (workspace: string, scope: RunScope) => {
    const inputs = resolve(workspace, INPUTS_DIRECTORY);
    const { artifacts } = await deps.ports.documents.list(scope);
    await mkdir(inputs, { recursive: true });
    for (const item of artifacts) {
      if (
        !isDocumentKind(item.kind) &&
        item.kind !== "design" &&
        item.kind !== MATERIAL_KIND
      )
        continue;
      const document = await deps.ports.documents.read(
        scope,
        item.artifactId,
        undefined,
      );
      await writeFile(
        resolve(inputs, inputFileName(item)),
        sourceText(document),
      );
    }
  };
  const files = (context: ToolContext) => {
    const { workspace } = context;
    if (workspace === undefined) throw new Error("workspace_unavailable");
    return {
      workspace,
      inputs: resolve(workspace, INPUTS_DIRECTORY),
      tools: workspaceTools({ workdir: workspace }),
    };
  };
  const answer = ({
    content,
    isError,
  }: {
    content: string;
    isError?: true;
  }): ToolResult => (isError ? { content, isError } : content);
  const definitions = workspaceTools({ workdir: process.cwd() }).definitions;
  const schemaOf = (name: "read_file" | "search_files") =>
    definitions.find((each) => each.name === name)?.inputSchema ?? {};

  return [
    defineTool({
      name: "read_file",
      description: INPUT_READ_DESCRIPTION,
      input: offeredAs(ReadSaved, schemaOf("read_file")),
      workspace: true,
      run: async (input, context) => {
        if (savedResultKey(input.path) !== undefined)
          return readSaved(input, context);
        try {
          const { workspace, inputs, tools } = files(context);
          await place(workspace, deps.scope(context));
          // The search tool answers with names inside the inputs folder; the task names paths from
          // the working folder.
          const target = input.path.startsWith(`${INPUTS_DIRECTORY}/`)
            ? resolve(workspace, input.path)
            : resolve(inputs, input.path);
          const located = await locate(inputs, target);
          if (located.kind === "outside")
            return { content: INPUT_PATH_REFUSED, isError: true };
          if (located.kind === "missing")
            return {
              content: missingInputFile(input.path, located.available),
              isError: true,
            };
          return answer(
            await tools.run(
              "read_file",
              { ...input, path: located.path },
              context.signal,
            ),
          );
        } catch (error) {
          if (context.signal.aborted) throw error;
          return refused("read_file", error);
        }
      },
    }),
    defineTool({
      name: "search_files",
      description: INPUT_SEARCH_DESCRIPTION,
      input: offeredAs(Search, schemaOf("search_files")),
      workspace: true,
      run: async (input, context) => {
        try {
          const { workspace, inputs, tools } = files(context);
          await place(workspace, deps.scope(context));
          return answer(
            await tools.run(
              "search_files",
              { ...input, path: inputs },
              context.signal,
            ),
          );
        } catch (error) {
          if (context.signal.aborted) throw error;
          return refused("search_files", error);
        }
      },
    }),
  ] as PluginTool[];
}
