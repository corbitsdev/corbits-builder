import { readFile } from "node:fs/promises";
import { relative, sep } from "node:path";
import {
  defineTool,
  errorCode,
  resolveInside,
  type Tool,
} from "@corbits-experimental/core-adapter-kit";
import { type } from "arktype";
import { globMatcher, type PathMatcher } from "./glob.ts";
import { walkFiles } from "./walk.ts";

const DEFAULT_FILE_LIMIT = 1000;
const DEFAULT_MATCH_LIMIT = 500;
// A minified bundle is one enormous line; a match in it is shown, not the whole file.
const MAX_LINE_CHARS = 400;

// Descriptions read after "must be" in an argument error, as Core's posix tools write theirs.
const where = type.string.describe("a path relative to the working directory");
const limit = (what: string) =>
  type("number.integer > 0").describe(`a maximum number of ${what}`);

const clip = (line: string): string =>
  line.length <= MAX_LINE_CHARS ? line : `${line.slice(0, MAX_LINE_CHARS)}…`;

const shownOf = (shown: number, total: number, what: string): string =>
  total > shown ? `\n[${String(shown)} of ${String(total)} ${what} shown]` : "";

function compile(pattern: string): RegExp {
  try {
    return new RegExp(pattern);
  } catch (error) {
    throw new Error(
      `invalid regular expression: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function textOf(
  path: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path, { signal });
  } catch (error) {
    const code = errorCode(error);
    // Gone or unreadable since the walk listed it: nothing to search.
    if (code === "ENOENT" || code === "EACCES" || code === "EISDIR")
      return undefined;
    throw error;
  }
  return bytes.includes(0) ? undefined : bytes.toString("utf8");
}

type Line = {
  readonly number: number;
  readonly text: string;
  readonly match: boolean;
};

// The matching lines with `context` lines around each, adjacent windows merged; `--` separates
// windows, `:` marks a match and `-` a context line, as grep prints them.
function window(
  lines: readonly string[],
  hits: readonly number[],
  context: number,
): Line[][] {
  const groups: Line[][] = [];
  const hitSet = new Set(hits);
  let last = -1;
  for (const hit of hits) {
    const start = Math.max(0, hit - context);
    const end = Math.min(lines.length - 1, hit + context);
    const group =
      start <= last + 1 && groups.length > 0 ? groups.at(-1) : undefined;
    const target = group ?? [];
    if (group === undefined) groups.push(target);
    for (let i = Math.max(start, last + 1); i <= end; i++) {
      target.push({
        number: i + 1,
        text: lines[i] ?? "",
        match: hitSet.has(i),
      });
    }
    last = end;
  }
  return groups;
}

function grepTool(realRoot: string): Tool {
  return defineTool({
    name: "grep",
    description:
      "Search file contents in the working directory by regular expression. Prints path:line:text for each matching line; .git and node_modules are skipped.",
    input: type({
      pattern: type.string.describe("a JavaScript regular expression"),
      "path?": where,
      "glob?": type.string.describe(
        "a glob the searched file paths must match",
      ),
      "context?": type("number.integer >= 0").describe(
        "a number of lines around each match",
      ),
      "limit?": limit("matching lines"),
    }),
    handler: async (args, { signal }) => {
      const regex = compile(args.pattern);
      const raw = args.path ?? ".";
      const base = await resolveInside(realRoot, raw);
      const matcher: PathMatcher | undefined =
        args.glob === undefined ? undefined : globMatcher(args.glob);
      const max = args.limit ?? DEFAULT_MATCH_LIMIT;
      const context = args.context ?? 0;
      const out: string[] = [];
      let total = 0;
      let shown = 0;
      for await (const file of walkFiles(realRoot, base, raw, signal)) {
        if (matcher !== undefined && !matcher(file.relative)) continue;
        const text = await textOf(file.path, signal);
        if (text === undefined) continue;
        const lines = text.split("\n");
        const hits = lines.flatMap((line, i) => (regex.test(line) ? [i] : []));
        total += hits.length;
        const room = max - shown;
        if (hits.length === 0 || room <= 0) continue;
        const kept = hits.slice(0, room);
        shown += kept.length;
        for (const group of window(lines, kept, context)) {
          if (context > 0 && out.length > 0) out.push("--");
          for (const line of group) {
            const mark = line.match ? ":" : "-";
            out.push(
              `${file.relative}${mark}${String(line.number)}${mark}${clip(line.text)}`,
            );
          }
        }
      }
      if (total === 0) return `no matches for /${args.pattern}/`;
      return `${out.join("\n")}${shownOf(shown, total, "matching lines")}`;
    },
  });
}

function searchFilesTool(realRoot: string): Tool {
  return defineTool({
    name: "search_files",
    description:
      "Find files in the working directory whose path matches a glob (** spans directories, {a,b} is either; a glob without / matches the file name). .git and node_modules are skipped.",
    input: type({
      pattern: type.string.describe(
        "a glob such as **/*.ts or src/*.{css,html}",
      ),
      "path?": where,
      "limit?": limit("paths"),
    }),
    handler: async (args, { signal }) => {
      const matcher = globMatcher(args.pattern);
      const raw = args.path ?? ".";
      const base = await resolveInside(realRoot, raw);
      const folder = relative(realRoot, base).split(sep).join("/");
      const max = args.limit ?? DEFAULT_FILE_LIMIT;
      const found: string[] = [];
      let total = 0;
      for await (const file of walkFiles(realRoot, base, raw, signal)) {
        // A glob with a directory in it is read from the folder searched, not the workdir.
        const fromBase =
          folder === ""
            ? file.relative
            : file.relative.slice(folder.length + 1);
        if (!matcher(fromBase)) continue;
        total++;
        if (found.length < max) found.push(file.relative);
      }
      if (total === 0) return `no files match ${args.pattern}`;
      return `${found.join("\n")}${shownOf(found.length, total, "paths")}`;
    },
  });
}

export function searchTools(realRoot: string): Tool[] {
  return [searchFilesTool(realRoot), grepTool(realRoot)];
}
