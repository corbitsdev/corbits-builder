export type ShellTarget = {
  paths: { workspace: string };
  hostPath(path: string, from: string): string;
  modelText(text: string): string;
  exec(
    command: string,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ code: number; output: string; timedOut: boolean }>;
};

/** content is Markdown for a model to read; data is the same answer for a script, printed by --json. */
export type ToolResult = { content: string; data?: unknown; isError?: boolean };

/**
 * A tool an agent runs through the one `builder` command in its isolation target.
 * A tool is an Interchange tool definition with a run function.
 */
export type HostTool = {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  /** cwd is the folder the command ran in, as the model sees it; the target maps it to the host. */
  run(input: Record<string, unknown>, call: { cwd: string }): Promise<string | ToolResult>;
};
