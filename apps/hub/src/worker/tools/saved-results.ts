// Reading back a tool result that was trimmed: compaction's note and the shell's cut output both
// tell the agent to read_file a tool-output:/// URI, so an agent with no workspace still has a
// read_file, one that reads only those.
import { type } from "arktype";
import { savedResultKey } from "@corbits-builder/schemas/saved-result";
import {
  defineTool,
  type PluginTool,
  type ToolContext,
  type ToolResult,
} from "@corbits-builder/plugin/tools";
import {
  SAVED_RESULT_DESCRIPTION,
  SAVED_RESULT_FIELDS,
  SAVED_RESULT_ONLY,
  savedResultMissing,
} from "../../config/tools.ts";
import { described } from "./schema.ts";

/** Text with 1-based line numbers, as the workspace's read_file answers. */
export function numberedLines(
  text: string,
  offset = 0,
  limit?: number,
): string {
  const lines = text.split("\n");
  return lines
    .slice(offset, offset + (limit ?? lines.length))
    .map((line, i) => `${String(offset + i + 1).padStart(6, " ")}\t${line}`)
    .join("\n");
}

export const ReadSaved = type({
  path: "string > 0",
  "offset?": "number.integer >= 0",
  "limit?": "number.integer > 0",
});

/** The saved result a tool-output URI names, read through the run's hub. */
export async function readSaved(
  input: typeof ReadSaved.infer,
  context: ToolContext,
): Promise<ToolResult> {
  const key = savedResultKey(input.path);
  if (key === undefined) return { content: SAVED_RESULT_ONLY, isError: true };
  const text = await context.hub.savedResult(key);
  if (text === undefined)
    return { content: savedResultMissing(input.path), isError: true };
  return numberedLines(text, input.offset, input.limit);
}

export const savedResultTool = (): PluginTool =>
  defineTool({
    name: "read_file",
    description: SAVED_RESULT_DESCRIPTION,
    input: described(ReadSaved, SAVED_RESULT_FIELDS),
    run: readSaved,
  }) as PluginTool;
