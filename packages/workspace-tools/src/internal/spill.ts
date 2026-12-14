import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
  savedResultUri,
  shellOutputKey,
} from "@corbits-builder/schemas/saved-result";

// What fails a build is usually named on a line like these, often far above the last lines.
const ERROR_LINE =
  /error|fail|✗|exception|panic|fatal|denied|cannot|not found/i;
const LINE_CHARS = 240;
const NOTE_CHARS = 320;
const TAIL_LINES = 120;
// At most this share of the room goes to error lines above the tail.
const ERROR_SHARE = 0.5;

export type Spill = {
  readonly directory: string;
  readonly maxResultChars: number;
};

/**
 * The output's first line, its error lines nearest the end and its last lines, with a note
 * naming the key the whole output is read back by.
 */
export function trimOutput(
  output: string,
  key: string,
  maxChars: number,
): string {
  const lines = output
    .split("\n")
    .map((line) =>
      line.length <= LINE_CHARS ? line : `${line.slice(0, LINE_CHARS)}…`,
    );
  const room = Math.max(0, maxChars - NOTE_CHARS);
  const errorRoom = room * ERROR_SHARE;
  let errorsAbove = 0;
  for (const [index, line] of lines.entries()) {
    if (index === 0 || ERROR_LINE.test(line)) errorsAbove += line.length + 1;
  }
  const tail: string[] = [];
  let used = 0;
  for (const line of lines.slice(1).reverse()) {
    if (tail.length === TAIL_LINES) break;
    if (ERROR_LINE.test(line)) errorsAbove -= line.length + 1;
    if (used + line.length + 1 + Math.min(errorsAbove, errorRoom) > room) break;
    used += line.length + 1;
    tail.unshift(line);
  }
  const head = lines.slice(0, 1);
  let errorUsed = (head[0]?.length ?? 0) + 1;
  const errors: string[] = [];
  // Nearest the tail first, so early warnings do not crowd out the failure that ended the run.
  for (const line of lines.slice(1, lines.length - tail.length).reverse()) {
    if (!ERROR_LINE.test(line) || errorUsed + line.length + 1 > errorRoom)
      continue;
    errorUsed += line.length + 1;
    errors.unshift(line);
  }
  const kept = [...head, ...errors];
  const omitted = lines.length - kept.length - tail.length;
  if (omitted > 0) kept.push(`[${String(omitted)} lines left out]`);
  kept.push(
    ...tail,
    `[run_shell output trimmed to its first line, its error lines and its last ${String(tail.length)} of ${String(lines.length)} lines; read_file ${savedResultUri(key)} returns all ${String(output.length)} characters]`,
  );
  return kept.join("\n");
}

/**
 * Shell output longer than the limit is written whole under `directory` and answered trimmed.
 * The key is the output's hash, not the call's id: a command that fails the same way twice must
 * read the same, which the director's repetition brake compares.
 */
export async function spillOutput(
  output: string,
  spill: Spill,
): Promise<string> {
  if (output.length <= spill.maxResultChars) return output;
  const clean = stripVTControlCharacters(output);
  if (clean.length <= spill.maxResultChars) return clean;
  const key = shellOutputKey(Bun.hash(clean).toString(36));
  const trimmed = trimOutput(clean, key, spill.maxResultChars);
  await mkdir(spill.directory, { recursive: true });
  await writeFile(join(spill.directory, key), clean, "utf8");
  return trimmed;
}
