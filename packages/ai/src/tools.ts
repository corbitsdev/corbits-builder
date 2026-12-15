export type { HostTool, ToolResult } from "@corbits-builder/schemas/tools";

export type ShellTarget = {
  paths: { workspace: string };
  hostPath(path: string, from: string): string;
  modelText(text: string): string;
  exec(
    command: string,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ code: number; output: string; timedOut: boolean }>;
};
