import { dirname, isAbsolute } from "node:path";
import type { ToolCall, ToolResult } from "@intx/types/runtime";
import { type } from "arktype";
import { PATCH_STOPPED } from "../config/tools.ts";
import { toolSucceeded } from "./workspace-paths.ts";

const ADD = "*** Add File: ";
// GPT adapters return apply_patch as edit_file({ input }) so no other model sees a new tool.
export const ApplyPatchArguments = type({ "+": "reject", input: "string" });
const BEGIN = "*** Begin Patch";
const DELETE = "*** Delete File: ";
const END = "*** End Patch";
const END_OF_FILE = "*** End of File";
const FILE_HEADER = /^\*\*\* (?:Add|Delete|Update) File: /;
const HUNK_HEADER = "@@";
const MOVE = "*** Move to: ";
const UPDATE = "*** Update File: ";

const quote = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;

function refuse(reason: string): never {
  throw new Error(`invalid_patch: ${reason}`);
}

function patchPath(raw: string): string {
  const path = raw.trim();
  const invalid =
    path === "" ||
    isAbsolute(path) ||
    path.split(/[\\/]/).includes("..") ||
    path.includes("\0");
  if (invalid) refuse(`"${raw}" is not a workspace-relative path`);
  return path;
}

function hunks(lines: string[]): { before: string[]; after: string[] }[] {
  const found: { before: string[]; after: string[] }[] = [];
  let current: { before: string[]; after: string[] } | undefined;
  for (const line of lines) {
    if (line === END_OF_FILE) continue;
    if (line.startsWith(HUNK_HEADER)) {
      current = undefined;
      continue;
    }
    if (!current) {
      current = { before: [], after: [] };
      found.push(current);
    }
    const marker = line.charAt(0);
    const text = line.slice(1);
    if (marker === "-") current.before.push(text);
    else if (marker === "+") current.after.push(text);
    else if (marker === " " || marker === "") {
      current.before.push(text);
      current.after.push(text);
    } else refuse(`bad hunk line "${line}"`);
  }
  return found;
}

function fileCalls(header: string, lines: string[]): Omit<ToolCall, "id">[] {
  if (header.startsWith(ADD)) {
    const path = patchPath(header.slice(ADD.length));
    let content = "";
    for (const line of lines) {
      if (!line.startsWith("+"))
        refuse(`added line must start with +: "${line}"`);
      content += `${line.slice(1)}\n`;
    }
    return [{ name: "write_file", arguments: { path, content } }];
  }
  if (header.startsWith(DELETE)) {
    const path = patchPath(header.slice(DELETE.length));
    if (lines.length > 0) refuse(`deleted file ${path} must not contain lines`);
    return [
      { name: "run_shell", arguments: { command: `rm -- ${quote(path)}` } },
    ];
  }
  const from = patchPath(header.slice(UPDATE.length));
  const calls: Omit<ToolCall, "id">[] = [];
  let path = from;
  let changes = lines;
  const [first, ...rest] = lines;
  if (first?.startsWith(MOVE)) {
    path = patchPath(first.slice(MOVE.length));
    changes = rest;
    const command = `mkdir -p -- ${quote(dirname(path))} && mv -- ${quote(from)} ${quote(path)}`;
    calls.push({ name: "run_shell", arguments: { command } });
  }
  for (const hunk of hunks(changes)) {
    const before = hunk.before.join("\n");
    // edit_file locates its target by old_string, so reject empty targets upfront.
    if (before === "")
      refuse(`hunk in ${from} has no context or removed lines`);
    const after = hunk.after.join("\n");
    calls.push({
      name: "edit_file",
      arguments: { path, old_string: before, new_string: after },
    });
  }
  if (calls.length === 0) refuse(`update of ${from} has no changes`);
  return calls;
}

export function patchCalls(patch: string, callId: string): ToolCall[] {
  const lines = patch.trim().split(/\r?\n/);
  if (lines[0] !== BEGIN || lines.at(-1) !== END) {
    refuse(`patch must start with "${BEGIN}" and end with "${END}"`);
  }
  const sections: { header: string; lines: string[] }[] = [];
  for (const line of lines.slice(1, -1)) {
    if (FILE_HEADER.test(line)) {
      sections.push({ header: line, lines: [] });
      continue;
    }
    const section = sections.at(-1);
    if (!section) refuse(`"${line}" appears before the first file header`);
    section.lines.push(line);
  }
  if (sections.length === 0) refuse("patch names no files");
  const calls: ToolCall[] = [];
  for (const section of sections) {
    for (const call of fileCalls(section.header, section.lines)) {
      calls.push({ id: `${callId}-${calls.length}`, ...call });
    }
  }
  return calls;
}

export async function runPatch(
  callId: string,
  input: string,
  offered: (name: string) => boolean,
  runStep: (step: ToolCall) => Promise<ToolResult>,
): Promise<ToolResult> {
  // Each step runs as the tool call it maps to so checks and reports stay uniform.
  const steps = patchCalls(input, callId);
  for (const step of steps) {
    if (!offered(step.name)) {
      return { callId, content: `unknown_tool: ${step.name}`, isError: true };
    }
  }
  const reports: string[] = [];
  for (const step of steps) {
    const result = await runStep(step);
    if (typeof result.content === "string" && result.content) {
      reports.push(result.content);
    }
    const failed =
      result.isError || (step.name === "run_shell" && !toolSucceeded(result));
    if (failed) {
      reports.push(PATCH_STOPPED);
      return {
        ...result,
        callId,
        isError: true,
        content: reports.join("\n\n"),
      };
    }
  }
  return { callId, content: reports.join("\n\n") };
}
