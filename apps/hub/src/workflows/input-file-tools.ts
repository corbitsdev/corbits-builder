import { mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { defineTool, type BaseEnv } from "@intx/agent/authoring";
import { createPosixTools, TOOL_NAMES } from "@intx/tools-posix";
import { createBlobReader } from "@intx/types/runtime";
import { HUB_CREDENTIAL_HANDLE } from "@intx/types/credential-delivery";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import { INPUTS_DIRECTORY } from "@corbits-builder/schemas/app-files";
import {
  ArtifactContent,
  MATERIAL_KIND,
  isDocumentKind,
  type ArtifactListItem,
} from "@corbits-builder/schemas/artifact";
import { workflowHttpJson } from "@corbits-builder/plugin/http-json";
import { resolveWorkflowProjectScope } from "@corbits-builder/plugin/project-scope";
import { HubArtifactList } from "../artifacts/tools.ts";
import { projectScopeFailure } from "./project-scope.ts";
import { savedResultPath } from "./saved-result-tools.ts";
import { sourceDocument } from "./source-document.ts";

const MAX_LISTED_FILES = 20;
const PATH_FAILURE = `read_file here reads a file inside ${INPUTS_DIRECTORY} or a tool-output:///... URI; that path is neither.`;

type InputDocument = Pick<ArtifactListItem, "artifactId" | "kind" | "title">;

interface InputFileEnv extends BaseEnv {
  capabilities: RuntimeCapabilities;
}

type InputPathResult =
  | { kind: "ok"; path: string }
  | { kind: "outside" }
  | { kind: "missing"; available: string[] };

export function inputFileName(document: InputDocument): string {
  if (document.kind !== MATERIAL_KIND) return document.kind + ".md";
  const title = document.title.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 100);
  return title + "-" + document.artifactId + ".md";
}

function isInside(root: string, target: string): boolean {
  const location = relative(root, target);
  if (location === ".." || location.startsWith(".." + sep)) return false;
  if (isAbsolute(location)) return false;
  return true;
}

function resolveInputTarget(
  workdir: string,
  inputs: string,
  raw: string,
): string {
  if (raw.startsWith(INPUTS_DIRECTORY + "/")) return resolve(workdir, raw);
  return resolve(inputs, raw);
}

function isNotFoundError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return "code" in error && error.code === "ENOENT";
}

function missingFileMessage(raw: string, available: readonly string[]): string {
  if (available.length === 0) {
    return `No such file in ${INPUTS_DIRECTORY}: ${raw}. ${INPUTS_DIRECTORY} is empty.`;
  }
  const shown = available.slice(0, MAX_LISTED_FILES);
  const extra = available.length - shown.length;
  if (extra > 0) {
    return `No such file in ${INPUTS_DIRECTORY}: ${raw}. Available files: ${shown.join(", ")} (${extra} more).`;
  }
  return `No such file in ${INPUTS_DIRECTORY}: ${raw}. Available files: ${shown.join(", ")}.`;
}

async function resolveInputFile(
  inputs: string,
  requested: string,
): Promise<InputPathResult> {
  if (!isInside(inputs, requested)) return { kind: "outside" };
  let realTarget: string;
  try {
    realTarget = await realpath(requested);
  } catch (error) {
    // Non-ENOENT errors (ENOTDIR, ELOOP, ENAMETOOLONG) must never leak host paths.
    if (!isNotFoundError(error)) return { kind: "outside" };
    let entries: string[];
    try {
      entries = await readdir(inputs);
    } catch {
      return { kind: "missing", available: [] };
    }
    return { kind: "missing", available: entries.sort() };
  }
  let realInputs: string;
  try {
    realInputs = await realpath(inputs);
  } catch {
    return { kind: "outside" };
  }
  if (!isInside(realInputs, realTarget)) return { kind: "outside" };
  return { kind: "ok", path: realTarget };
}

async function filedDocuments(
  env: InputFileEnv,
  role: string,
  signal: AbortSignal,
) {
  const scope = await resolveWorkflowProjectScope(
    env.capabilities,
    role,
    signal,
  );
  const list = HubArtifactList.assert(
    await workflowHttpJson({
      capabilities: env.capabilities,
      handle: HUB_CREDENTIAL_HANDLE,
      path:
        "/api/tenants/" +
        encodeURIComponent(scope.tenantId) +
        "/projects/" +
        encodeURIComponent(scope.projectId) +
        "/artifacts",
      maxResponseBytes: Number.POSITIVE_INFINITY,
      signal,
    }),
  );
  return Promise.all(
    list.artifacts
      .filter(
        (item) =>
          isDocumentKind(item.kind) ||
          ["design", MATERIAL_KIND].includes(item.kind),
      )
      .map(async (item) => {
        const document = ArtifactContent.assert(
          await workflowHttpJson({
            capabilities: env.capabilities,
            handle: HUB_CREDENTIAL_HANDLE,
            path:
              "/api/tenants/" +
              encodeURIComponent(scope.tenantId) +
              "/projects/" +
              encodeURIComponent(scope.projectId) +
              "/artifacts/" +
              encodeURIComponent(item.artifactId),
            // A file never enters the model's context whole, so a large document is not refused.
            maxResponseBytes: Number.POSITIVE_INFINITY,
            signal,
          }),
        );
        return { ...item, content: sourceDocument(document).content };
      }),
  );
}

export function createInputFileTools(
  role: string,
  fetchDocuments: (
    env: InputFileEnv,
    signal: AbortSignal,
  ) => Promise<readonly (InputDocument & { content: string })[]> = (
    env,
    signal,
  ) => filedDocuments(env, role, signal),
) {
  return defineTool<InputFileEnv>({
    id: "@corbits-builder/input-file/tools",
    credentials: [{ handle: HUB_CREDENTIAL_HANDLE }],
    requires: ["capabilities"],
    definitions: [
      { name: TOOL_NAMES.READ_FILE },
      { name: TOOL_NAMES.SEARCH_FILES },
    ],
    factory: (env) => {
      const posix = createPosixTools({
        cwd: env.workdir,
        blobReader: createBlobReader(env.storage),
      });
      const inputs = resolve(env.workdir, INPUTS_DIRECTORY);
      let setup: Promise<void> | undefined;
      const place = async (signal: AbortSignal) => {
        const documents = await fetchDocuments(env, signal);
        await mkdir(inputs, { recursive: true });
        for (const document of documents) {
          const name = inputFileName(document);
          await writeFile(resolve(inputs, name), document.content);
        }
      };
      return {
        definitions: posix.definitions
          .filter(
            ({ name }) =>
              name === TOOL_NAMES.READ_FILE || name === TOOL_NAMES.SEARCH_FILES,
          )
          .map((definition) => {
            if (definition.name === TOOL_NAMES.READ_FILE)
              return {
                ...definition,
                description: `Read a document inside ${INPUTS_DIRECTORY} with line numbers, or read back the whole of an earlier tool result that was trimmed or cut short. For a saved result, pass the tool-output:///... URI its note gives.`,
              };
            return {
              ...definition,
              description: `Find files matching a glob pattern inside ${INPUTS_DIRECTORY}.`,
            };
          }),
        run: async (call, signal) => {
          setup ??= place(signal);
          try {
            await setup;
          } catch (error) {
            setup = undefined;
            return projectScopeFailure(call.id, error);
          }
          const at = (path: string) =>
            posix.run(
              { ...call, arguments: { ...call.arguments, path } },
              signal,
            );
          if (call.name === TOOL_NAMES.SEARCH_FILES) return at(inputs);
          const raw = call.arguments["path"];
          const refused = {
            callId: call.id,
            content: PATH_FAILURE,
            isError: true,
          };
          if (typeof raw !== "string") return refused;
          const saved = savedResultPath(raw);
          if (saved) return at(saved);
          // The search tool answers with names inside the inputs folder; the task names paths from
          // the working folder.
          const target = resolveInputTarget(env.workdir, inputs, raw);
          const resolved = await resolveInputFile(inputs, target);
          if (resolved.kind === "outside") return refused;
          if (resolved.kind === "missing") {
            return {
              callId: call.id,
              content: missingFileMessage(raw, resolved.available),
              isError: true,
            };
          }
          return at(resolved.path);
        },
      };
    },
  });
}
