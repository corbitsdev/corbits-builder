#!/usr/bin/env bun
// head, tail, wc, grep and printf for Windows, where Bun's shell has none and models use them in
// almost every pipeline (grep and printf live in unix-grep.ts and unix-printf.ts). Run as `bun unix-tools.ts <tool> [flags] [files...]`; with no files a tool reads stdin.
// Only the flags models actually use are supported: head/tail -n N (tail also -n +N) and -c N, and
// wc -l -w -c -m.
import { grep } from "./unix-grep.ts";
import { printf } from "./unix-printf.ts";

const [tool, ...args] = process.argv.slice(2);

function fail(message: string): never {
  process.stderr.write(`${tool}: ${message}\n`);
  process.exit(1);
}

type Parsed = { flags: Map<string, string>; files: string[] };

/** `-n 5`, `-n5`, `-5` (head/tail) and `--lines=5` forms; booleans for the wc switches. */
function parse(valued: readonly string[], switches: readonly string[]): Parsed {
  const flags = new Map<string, string>();
  const files: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args.at(i) ?? "";
    if (arg === "--") {
      files.push(...args.slice(i + 1));
      break;
    }
    const long = /^--(lines|bytes)(?:=(.*))?$/.exec(arg);
    const numeric = /^-(\d+)$/.exec(arg);
    if (long !== null) {
      const name = long[1] === "lines" ? "n" : "c";
      flags.set(
        name,
        long[2] ??
          args.at((i += 1)) ??
          fail(`option requires an argument -- '${name}'`),
      );
    } else if (numeric !== null) flags.set("n", numeric[1] ?? "10");
    else if (arg.startsWith("-") && arg.length > 1) {
      for (let at = 1; at < arg.length; at += 1) {
        const letter = arg.charAt(at);
        if (valued.includes(letter)) {
          const attached = arg.slice(at + 1);
          flags.set(
            letter,
            attached !== ""
              ? attached
              : (args.at((i += 1)) ??
                  fail(`option requires an argument -- '${letter}'`)),
          );
          break;
        }
        if (!switches.includes(letter)) fail(`invalid option -- '${letter}'`);
        flags.set(letter, "");
      }
    } else files.push(arg);
  }
  return { flags, files };
}

async function inputs(
  files: string[],
): Promise<{ name: string; bytes: Uint8Array }[]> {
  if (files.length === 0) {
    return [{ name: "", bytes: new Uint8Array(await Bun.stdin.arrayBuffer()) }];
  }
  const found: { name: string; bytes: Uint8Array }[] = [];
  for (const name of files) {
    if (name === "-") {
      found.push({
        name,
        bytes: new Uint8Array(await Bun.stdin.arrayBuffer()),
      });
      continue;
    }
    const file = Bun.file(name);
    if (!(await file.exists()))
      fail(`cannot open '${name}' for reading: No such file or directory`);
    found.push({ name, bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  return found;
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** Lines with their endings kept, so the output is byte-for-byte what was selected. */
function lines(source: string): string[] {
  return source.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function count(raw: string | undefined): { n: number; from: boolean } {
  const value = raw ?? "10";
  const from = value.startsWith("+");
  const n = Number(from ? value.slice(1) : value);
  if (!Number.isInteger(n) || n < 0)
    fail(`invalid number of lines: '${value}'`);
  return { n, from };
}

const flush = (text: string) =>
  new Promise<void>((done) => {
    process.stdout.write(text, () => done());
  });

/**
 * head on stdin. It stops reading, and exits, as soon as it has what was asked for, so a producer
 * that never ends (`yes`, a dev server) is cut off by the closed pipe instead of holding head open.
 */
async function headStdin(n: number, bytesMode: boolean): Promise<void> {
  if (n === 0) return;
  const decoder = new TextDecoder();
  let out = "";
  let lineCount = 0;
  let byteCount = 0;
  for await (const chunk of Bun.stdin.stream()) {
    if (bytesMode) {
      const take = Math.min(chunk.length, n - byteCount);
      out += decoder.decode(chunk.slice(0, take), { stream: true });
      byteCount += take;
      if (byteCount >= n) break;
      continue;
    }
    const piece = decoder.decode(chunk, { stream: true });
    let start = 0;
    for (;;) {
      const newline = piece.indexOf("\n", start);
      if (newline === -1) {
        out += piece.slice(start);
        break;
      }
      out += piece.slice(start, newline + 1);
      start = newline + 1;
      lineCount += 1;
      if (lineCount >= n) {
        await flush(out);
        process.exit(0);
      }
    }
  }
  await flush(out);
  process.exit(0);
}

/** tail on stdin, keeping only the lines or bytes it may still print, so memory stays small. */
async function tailStdin(
  n: number,
  from: boolean,
  bytesMode: boolean,
): Promise<void> {
  const decoder = new TextDecoder();
  if (bytesMode) {
    let kept = new Uint8Array(0);
    let seen = 0;
    for await (const chunk of Bun.stdin.stream()) {
      if (from) {
        const skip = Math.max(0, n - 1 - seen);
        if (skip < chunk.length)
          await flush(decoder.decode(chunk.slice(skip), { stream: true }));
        seen += chunk.length;
      } else {
        const joined = new Uint8Array(kept.length + chunk.length);
        joined.set(kept);
        joined.set(chunk, kept.length);
        kept = joined.slice(Math.max(0, joined.length - n));
      }
    }
    if (!from) await flush(text(kept));
    return;
  }
  const last: string[] = [];
  let pending = "";
  let lineNumber = 0;
  const take = async (line: string) => {
    lineNumber += 1;
    if (from) {
      if (lineNumber >= n) await flush(line);
      return;
    }
    if (n === 0) return;
    last.push(line);
    if (last.length > n) last.shift();
  };
  for await (const chunk of Bun.stdin.stream()) {
    pending += decoder.decode(chunk, { stream: true });
    let newline = pending.indexOf("\n");
    while (newline !== -1) {
      await take(pending.slice(0, newline + 1));
      pending = pending.slice(newline + 1);
      newline = pending.indexOf("\n");
    }
  }
  if (pending !== "") await take(pending);
  if (!from) await flush(last.join(""));
}

async function headOrTail(): Promise<void> {
  const { flags, files } = parse(["n", "c"], []);
  const bytesMode = flags.has("c");
  const { n, from } = count(bytesMode ? flags.get("c") : flags.get("n"));
  if (files.length === 0) {
    if (tool === "head") await headStdin(n, bytesMode);
    else await tailStdin(n, from, bytesMode);
    return;
  }
  const all = await inputs(files);
  let out = "";
  all.forEach((input, index) => {
    if (all.length > 1)
      out += `${index > 0 ? "\n" : ""}==> ${input.name} <==\n`;
    if (bytesMode) {
      const slice =
        tool === "head"
          ? input.bytes.slice(0, n)
          : from
            ? input.bytes.slice(n - 1)
            : input.bytes.slice(Math.max(0, input.bytes.length - n));
      out += text(slice);
      return;
    }
    const each = lines(text(input.bytes));
    if (tool === "head") out += each.slice(0, n).join("");
    else if (from) out += each.slice(Math.max(0, n - 1)).join("");
    else out += n === 0 ? "" : each.slice(-n).join("");
  });
  process.stdout.write(out);
}

async function wc(): Promise<void> {
  const { flags, files } = parse([], ["l", "w", "c", "m"]);
  const chosen = ["l", "w", "c", "m"].filter((letter) => flags.has(letter));
  const columns = chosen.length > 0 ? chosen : ["l", "w", "c"];
  const rows = (await inputs(files)).map((input) => {
    const content = text(input.bytes);
    const counts: Record<string, number> = {
      l: (content.match(/\n/g) ?? []).length,
      w: (content.match(/\S+/g) ?? []).length,
      c: input.bytes.length,
      m: Array.from(content).length,
    };
    return { name: input.name, counts };
  });
  const total = Object.fromEntries(
    columns.map((c) => [
      c,
      rows.reduce((sum, row) => sum + (row.counts[c] ?? 0), 0),
    ]),
  );
  const width = Math.max(
    1,
    ...Object.values(total).map((value) => String(value).length),
  );
  const show = (counts: Record<string, number>, name: string) =>
    `${columns.map((c) => String(counts[c] ?? 0).padStart(width)).join(" ")}${name === "" ? "" : ` ${name}`}\n`;
  let out = rows.map((row) => show(row.counts, row.name)).join("");
  if (rows.length > 1) out += show(total, "total");
  process.stdout.write(out);
}

process.stdout.on("error", () => process.exit(0));
if (tool === "head" || tool === "tail") await headOrTail();
else if (tool === "wc") await wc();
else if (tool === "grep") process.exit(await grep(args));
else if (tool === "printf") {
  if (args.length === 0) {
    process.stderr.write("printf: usage: printf format [arguments]\n");
    process.exit(2);
  }
  const result = printf(args);
  await new Promise<void>((done) =>
    process.stdout.write(result.output, () => done()),
  );
  process.exit(result.status);
} else fail("unknown tool");
