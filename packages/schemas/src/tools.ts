/** content is Markdown for a model to read; data is the same answer for a script, printed by --json. */
export type ToolResult = { content: string; data?: unknown; isError?: boolean };

/**
 * A tool an agent runs through the one `builder` command in its isolation target.
 * A tool is a Core tool definition with a run function.
 */
export type HostTool = {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  run(
    input: Record<string, unknown>,
    call: ToolCall,
  ): Promise<string | ToolResult>;
};

export type ToolCall = {
  /** The folder the command ran in, as the model sees it; the target maps it to the host. */
  cwd: string;
  /** Aborts when the command that made the call is gone, such as after the shell's timeout. */
  signal?: AbortSignal;
};
