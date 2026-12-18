#!/usr/bin/env bun
// head, tail and wc for Windows, where Bun's shell has none and models use them in almost every
// pipeline. Run as `bun unix-tools.ts <tool> [flags] [files...]`; with no files a tool reads stdin.
// Only the flags models actually use are supported: head/tail -n N (tail also -n +N) and -c N, and
// wc -l -w -c -m.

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
      flags.set(name, long[2] ?? args.at((i += 1)) ?? fail(`option requires an argument -- '${name}'`));
    } else if (numeric !== null) flags.set("n", numeric[1] ?? "10");
    else if (arg.startsWith("-") && arg.length > 1) {
      for (let at = 1; at < arg.length; at += 1) {
        const letter = arg.charAt(at);
        if (valued.includes(letter)) {
          const attached = arg.slice(at + 1);
          flags.set(letter, attached !== "" ? attached : (args.at((i += 1)) ?? fail(`option requires an argument -- '${letter}'`)));
          break;
        }
        if (!switches.includes(letter)) fail(`invalid option -- '${letter}'`);
        flags.set(letter, "");
      }
    } else files.push(arg);
  }
  return { flags, files };
}

async function inputs(files: string[]): Promise<{ name: string; bytes: Uint8Array }[]> {
  if (files.length === 0) {
    return [{ name: "", bytes: new Uint8Array(await Bun.stdin.arrayBuffer()) }];
  }
  const found: { name: string; bytes: Uint8Array }[] = [];
  for (const name of files) {
    if (name === "-") {
      found.push({ name, bytes: new Uint8Array(await Bun.stdin.arrayBuffer()) });
      continue;
    }
    const file = Bun.file(name);
    if (!(await file.exists())) fail(`cannot open '${name}' for reading: No such file or directory`);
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
  if (!Number.isInteger(n) || n < 0) fail(`invalid number of lines: '${value}'`);
  return { n, from };
}

async function headOrTail(): Promise<void> {
  const { flags, files } = parse(["n", "c"], []);
  const bytesMode = flags.has("c");
  const { n, from } = count(bytesMode ? flags.get("c") : flags.get("n"));
  const all = await inputs(files);
  let out = "";
  all.forEach((input, index) => {
    if (all.length > 1) out += `${index > 0 ? "\n" : ""}==> ${input.name} <==\n`;
    if (bytesMode) {
      const slice =
        tool === "head" ? input.bytes.slice(0, n) : from ? input.bytes.slice(n - 1) : input.bytes.slice(Math.max(0, input.bytes.length - n));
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
      m: [...content].length,
    };
    return { name: input.name, counts };
  });
  const total = Object.fromEntries(columns.map((c) => [c, rows.reduce((sum, row) => sum + (row.counts[c] ?? 0), 0)]));
  const width = Math.max(1, ...Object.values(total).map((value) => String(value).length));
  const show = (counts: Record<string, number>, name: string) =>
    `${columns.map((c) => String(counts[c] ?? 0).padStart(width)).join(" ")}${name === "" ? "" : ` ${name}`}\n`;
  let out = rows.map((row) => show(row.counts, row.name)).join("");
  if (rows.length > 1) out += show(total, "total");
  process.stdout.write(out);
}

process.stdout.on("error", () => process.exit(0));
if (tool === "head" || tool === "tail") await headOrTail();
else if (tool === "wc") await wc();
else fail("unknown tool");
