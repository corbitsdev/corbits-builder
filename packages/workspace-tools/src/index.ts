// The file and shell tools the model directs inside a workspace's sandbox child. Built from Core's
// posix tools, under the names the model has always been given.

import { realpathSync } from "node:fs";
import {
  heldTools,
  type HeldTools,
  type Tool,
  type ToolUse,
} from "@corbits-experimental/core-adapter-kit";
import { posixTools } from "@corbits-experimental/core-adapter-tools-posix";
import { searchTools } from "./internal/search-tools.ts";
import { spillOutput } from "./internal/spill.ts";

export type WorkspaceToolOptions = {
  readonly workdir: string;
  readonly shell?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  /** Where full shell output goes when the result is trimmed; the result names the key. */
  readonly spill?: {
    readonly directory: string;
    readonly maxResultChars: number;
  };
};
export type WorkspaceToolName =
  | "read_file"
  | "write_file"
  | "edit_file"
  | "run_shell"
  | "search_files"
  | "grep";
export type WorkspaceToolDefinition = {
  readonly name: WorkspaceToolName;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
};
export type WorkspaceToolResult = {
  readonly content: string;
  readonly detail?: unknown;
  readonly isError?: true;
};

export interface WorkspaceTools {
  readonly definitions: readonly WorkspaceToolDefinition[];
  run(
    name: WorkspaceToolName,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<WorkspaceToolResult>;
}

// Core's name for each tool the model knows by another; `list_directory` and `git` are not
// offered (`search_files` and `run_shell` cover them).
const CORE_NAMES: Readonly<Record<WorkspaceToolName, string>> = {
  read_file: "read_file",
  write_file: "write_file",
  edit_file: "edit_file",
  run_shell: "shell",
  search_files: "search_files",
  grep: "grep",
};
const NAMES = Object.keys(CORE_NAMES) as WorkspaceToolName[];

// The child runs calls outside any run: nothing it does reads a run's bytes, so the context the
// kit's runner wants is an empty one whose byte reads refuse.
const NO_RUN: ToolUse["context"] = {
  runId: "",
  intentId: "",
  directorRef: "",
  bytes: {
    open: () =>
      Promise.reject(new Error("a workspace tool reads no run bytes")),
  },
};

type Content = Awaited<ReturnType<HeldTools["run"]>>["content"];

function textOf(content: Content): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => ("text" in block ? String(block.text) : ""))
      .join("");
  }
  return JSON.stringify(content);
}

export function workspaceTools(options: WorkspaceToolOptions): WorkspaceTools {
  // `env` here is the shell's environment as the caller composed it, not this process's.
  // oxlint-disable-next-line eslint/no-restricted-properties
  const { shell, env: shellEnv, timeoutMs, spill } = options;
  const realRoot = realpathSync(options.workdir);
  const core = new Map<string, Tool>(
    [
      ...posixTools({
        workdir: realRoot,
        ...(shell === undefined ? {} : { shell }),
        ...(shellEnv === undefined ? {} : { env: { ...shellEnv } }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      }),
      ...searchTools(realRoot),
    ].map((tool) => [tool.name, tool]),
  );
  const offered = NAMES.map((name): Tool => {
    const tool = core.get(CORE_NAMES[name]);
    if (tool === undefined)
      throw new Error(`Core's posix tools have no ${CORE_NAMES[name]}`);
    return { ...tool, name };
  });
  const runner = heldTools(offered);
  const known = new Set<string>(NAMES);
  return {
    definitions: offered.map(({ name, description, inputSchema }) => ({
      name: name as WorkspaceToolName,
      description,
      inputSchema,
    })),
    async run(name, args, signal) {
      if (!known.has(name))
        return { content: `unknown tool: ${String(name)}`, isError: true };
      const result = await runner.run(
        { id: crypto.randomUUID(), name, arguments: args },
        { grants: [], signal, context: NO_RUN },
      );
      let content = textOf(result.content);
      if (result.isError === true) {
        // Core's argument check names the tool it was defined as; the model only knows run_shell.
        if (name === "run_shell")
          content = content.replace(
            /^arguments for shell:/,
            "arguments for run_shell:",
          );
        return {
          content,
          ...(result.detail === undefined ? {} : { detail: result.detail }),
          isError: true,
        };
      }
      if (name === "run_shell" && spill !== undefined) {
        try {
          content = await spillOutput(content, spill);
        } catch {
          // The command already ran; its whole output is a better answer than a failure.
        }
      }
      return {
        content,
        ...(result.detail === undefined ? {} : { detail: result.detail }),
      };
    },
  };
}
