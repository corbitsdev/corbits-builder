// grep for Windows, where Bun's shell has none. Run through unix-tools.ts as `grep [OPTION...] PATTERN
// [FILE...]`. It covers what models write: -e -f -i -v -n -c -l -L -o -q -s -w -x -h -H -m -A -B -C
// -r -R --include --exclude --exclude-dir, and -G (default), -E, -F and -P patterns. A basic pattern
// reads `\|`, `\(`, `\)`, `\{`, `\+` and `\?` as operators, as GNU grep does; POSIX classes such as
// [[:alpha:]] work. Binary files report "Binary file X matches". Exit status: 0 for a match, 1 for
// none, 2 for an error (unless -q found a match). Standard input is read as a stream, so
// `producer | grep -m1 x` and `-q` stop at once.
import { readdir, stat } from "node:fs/promises";

type Mode = "basic" | "extended" | "fixed" | "perl";

type Options = {
  patterns: string[];
  mode: Mode;
  ignoreCase: boolean;
  invert: boolean;
  number: boolean;
  count: boolean;
  listMatching: boolean;
  listNonMatching: boolean;
  only: boolean;
  quiet: boolean;
  silent: boolean;
  recursive: boolean;
  word: boolean;
  line: boolean;
  skipBinary: boolean;
  max: number;
  before: number;
  after: number;
  context: boolean;
  withName: boolean | undefined;
  include: string[];
  exclude: string[];
  excludeDir: string[];
  files: string[];
};

class Usage extends Error {}

const POSIX_CLASSES: Record<string, string> = {
  alpha: "a-zA-Z",
  digit: "0-9",
  alnum: "a-zA-Z0-9",
  upper: "A-Z",
  lower: "a-z",
  space: "\\s",
  blank: " \\t",
  punct: "!-\\/:-@\\[-`{-~",
  xdigit: "0-9A-Fa-f",
  word: "\\w",
  print: "\\x20-\\x7e",
  graph: "\\x21-\\x7e",
  cntrl: "\\x00-\\x1f\\x7f",
};

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
}

/** A bracket expression starting at `at` (the `[`), as a JavaScript class and where it ends. */
function bracket(
  pattern: string,
  at: number,
): { source: string; next: number } {
  let cursor = at + 1;
  let source = "[";
  if (pattern.charAt(cursor) === "^") {
    source += "^";
    cursor += 1;
  }
  let first = true;
  while (cursor < pattern.length) {
    const c = pattern.charAt(cursor);
    if (c === "]" && !first) return { source: `${source}]`, next: cursor + 1 };
    first = false;
    const named = /^\[:([a-z]+):\]/.exec(pattern.slice(cursor));
    if (named !== null) {
      source += POSIX_CLASSES[named[1] ?? ""] ?? "";
      cursor += named[0].length;
    } else {
      // Inside a POSIX bracket a backslash is an ordinary character.
      source += c === "\\" || c === "[" || c === "]" ? `\\${c}` : c;
      cursor += 1;
    }
  }
  // No closing bracket: the `[` is an ordinary character.
  return { source: "\\[", next: at + 1 };
}

/** The JavaScript source for a pattern. `basic` reads `\|`, `\(`... as operators and `|`, `(`... as text. */
function toSource(pattern: string, mode: Mode): string {
  if (mode === "fixed") return escapeRegex(pattern);
  const basic = mode === "basic";
  let out = "";
  let at = 0;
  while (at < pattern.length) {
    const c = pattern.charAt(at);
    if (c === "[") {
      const piece = bracket(pattern, at);
      out += piece.source;
      at = piece.next;
    } else if (c === "\\") {
      const next = pattern.charAt(at + 1);
      at += 2;
      if (next === "<" || next === ">") out += "\\b";
      else if (basic && "|(){}+?".includes(next) && next !== "") out += next;
      else if (/[A-Za-z0-9]/.test(next) || next === "") out += `\\${next}`;
      else out += `\\${next}`;
    } else if (basic && "|(){}+?".includes(c)) {
      out += `\\${c}`;
      at += 1;
    } else if (
      basic &&
      c === "*" &&
      (out === "" || out.endsWith("(") || out.endsWith("|"))
    ) {
      out += "\\*";
      at += 1;
    } else {
      out += c;
      at += 1;
    }
  }
  return out;
}

function globToRegExp(glob: string): RegExp {
  let source = "";
  for (let at = 0; at < glob.length; at += 1) {
    const c = glob.charAt(at);
    if (c === "*") source += ".*";
    else if (c === "?") source += ".";
    else if (c === "[") {
      const piece = bracket(glob, at);
      source += piece.source;
      at = piece.next - 1;
    } else source += escapeRegex(c);
  }
  return new RegExp(`^${source}$`);
}

type Setter = (o: Options, value: string) => void;

const count = (value: string, what: string): number => {
  if (!/^\d+$/.test(value)) throw new Usage(`${value}: invalid ${what}`);
  return Number(value);
};
const context = (
  o: Options,
  value: string,
  side: "both" | "before" | "after",
) => {
  const n = count(value, "context length argument");
  if (side !== "before") o.after = n;
  if (side !== "after") o.before = n;
  o.context = true;
};

/** Flags without a value, by long name and by letter (several names may do the same). */
const SWITCHES: Record<string, (o: Options) => void> = {
  "ignore-case": (o) => void (o.ignoreCase = true),
  i: (o) => void (o.ignoreCase = true),
  y: (o) => void (o.ignoreCase = true),
  "no-ignore-case": (o) => void (o.ignoreCase = false),
  "invert-match": (o) => void (o.invert = true),
  v: (o) => void (o.invert = true),
  "line-number": (o) => void (o.number = true),
  n: (o) => void (o.number = true),
  count: (o) => void (o.count = true),
  c: (o) => void (o.count = true),
  "files-with-matches": (o) => void (o.listMatching = true),
  l: (o) => void (o.listMatching = true),
  "files-without-match": (o) => void (o.listNonMatching = true),
  L: (o) => void (o.listNonMatching = true),
  "only-matching": (o) => void (o.only = true),
  o: (o) => void (o.only = true),
  quiet: (o) => void (o.quiet = true),
  silent: (o) => void (o.quiet = true),
  q: (o) => void (o.quiet = true),
  "no-messages": (o) => void (o.silent = true),
  s: (o) => void (o.silent = true),
  recursive: (o) => void (o.recursive = true),
  "dereference-recursive": (o) => void (o.recursive = true),
  r: (o) => void (o.recursive = true),
  R: (o) => void (o.recursive = true),
  "extended-regexp": (o) => void (o.mode = "extended"),
  E: (o) => void (o.mode = "extended"),
  "fixed-strings": (o) => void (o.mode = "fixed"),
  F: (o) => void (o.mode = "fixed"),
  "basic-regexp": (o) => void (o.mode = "basic"),
  G: (o) => void (o.mode = "basic"),
  "perl-regexp": (o) => void (o.mode = "perl"),
  P: (o) => void (o.mode = "perl"),
  "word-regexp": (o) => void (o.word = true),
  w: (o) => void (o.word = true),
  "line-regexp": (o) => void (o.line = true),
  x: (o) => void (o.line = true),
  "with-filename": (o) => void (o.withName = true),
  H: (o) => void (o.withName = true),
  "no-filename": (o) => void (o.withName = false),
  h: (o) => void (o.withName = false),
  I: (o) => void (o.skipBinary = true),
  // Accepted and ignored: output styling and binary handling that do not change what matches.
  color: () => undefined,
  colour: () => undefined,
  "line-buffered": () => undefined,
  text: () => undefined,
  binary: () => undefined,
  null: () => undefined,
  a: () => undefined,
  U: () => undefined,
  z: () => undefined,
  T: () => undefined,
  Z: () => undefined,
  b: () => undefined,
};

/** Flags that take a value, by long name and by letter. */
const VALUED: Record<string, Setter> = {
  regexp: (o, v) => addPatterns(o, v),
  e: (o, v) => addPatterns(o, v),
  file: (_o, v) => void patternFiles.push(v),
  f: (_o, v) => void patternFiles.push(v),
  "max-count": (o, v) => void (o.max = count(v, "max count")),
  m: (o, v) => void (o.max = count(v, "max count")),
  "after-context": (o, v) => context(o, v, "after"),
  A: (o, v) => context(o, v, "after"),
  "before-context": (o, v) => context(o, v, "before"),
  B: (o, v) => context(o, v, "before"),
  context: (o, v) => context(o, v, "both"),
  C: (o, v) => context(o, v, "both"),
  include: (o, v) => void o.include.push(v),
  exclude: (o, v) => void o.exclude.push(v),
  "exclude-dir": (o, v) => void o.excludeDir.push(v),
  "binary-files": (o, v) => void (o.skipBinary = v === "without-match"),
  d: () => undefined,
  D: () => undefined,
};

let patternGiven = false;
const addPatterns = (o: Options, text: string) => {
  patternGiven = true;
  o.patterns.push(...text.split("\n"));
};

function newOptions(): Options {
  return {
    patterns: [],
    mode: "basic",
    ignoreCase: false,
    invert: false,
    number: false,
    count: false,
    listMatching: false,
    listNonMatching: false,
    only: false,
    quiet: false,
    silent: false,
    recursive: false,
    word: false,
    line: false,
    skipBinary: false,
    max: Number.POSITIVE_INFINITY,
    before: 0,
    after: 0,
    context: false,
    withName: undefined,
    include: [],
    exclude: [],
    excludeDir: [],
    files: [],
  };
}

/** One argument such as `--max-count=3`, `-n`, `-A2` or `-inr`; returns how many extra arguments it used. */
function applyArgument(o: Options, args: readonly string[], i: number): number {
  const arg = args[i] ?? "";
  if (arg.startsWith("--")) {
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    const valued = VALUED[name];
    if (valued !== undefined) {
      const given = eq === -1 ? args[i + 1] : arg.slice(eq + 1);
      if (given === undefined)
        throw new Usage(`option '${arg}' requires an argument`);
      valued(o, given);
      return eq === -1 ? 1 : 0;
    }
    const plain = SWITCHES[name];
    if (plain === undefined) throw new Usage(`unrecognized option '${arg}'`);
    plain(o);
    return 0;
  }
  const digits = /^-(\d+)$/.exec(arg);
  if (digits !== null) {
    context(o, digits[1] ?? "0", "both");
    return 0;
  }
  for (let at = 1; at < arg.length; at += 1) {
    const letter = arg.charAt(at);
    const valued = VALUED[letter];
    if (valued !== undefined) {
      const attached = arg.slice(at + 1);
      const given = attached !== "" ? attached : args[i + 1];
      if (given === undefined)
        throw new Usage(`option requires an argument -- '${letter}'`);
      valued(o, given);
      return attached !== "" ? 0 : 1;
    }
    const plain = SWITCHES[letter];
    if (plain === undefined) throw new Usage(`invalid option -- '${letter}'`);
    plain(o);
  }
  return 0;
}

function parse(args: readonly string[]): Options {
  const o = newOptions();
  patternGiven = false;
  const operands: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--") {
      operands.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith("-") && arg.length > 1) i += applyArgument(o, args, i);
    else operands.push(arg);
  }
  if (patternFiles.length > 0) patternGiven = true;
  if (!patternGiven) {
    const first = operands.shift();
    if (first === undefined) throw new Usage("no pattern given");
    addPatterns(o, first);
  }
  o.files = operands;
  return o;
}

const patternFiles: string[] = [];

function compile(o: Options): { test: RegExp; all: RegExp } | undefined {
  if (o.patterns.length === 0) return undefined;
  const sources = o.patterns.map((p) => toSource(p, o.mode));
  let source =
    sources.length === 1
      ? (sources[0] ?? "")
      : sources.map((s) => `(?:${s})`).join("|");
  if (o.line) source = `^(?:${source})$`;
  else if (o.word) source = `(?<!\\w)(?:${source})(?!\\w)`;
  const flags = o.ignoreCase ? "i" : "";
  try {
    return {
      test: new RegExp(source, flags),
      all: new RegExp(source, `${flags}g`),
    };
  } catch {
    throw new Usage("Invalid regular expression");
  }
}

async function* linesOf(
  chunks: AsyncIterable<Uint8Array>,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of chunks) {
    pending += decoder.decode(chunk, { stream: true });
    let newline = pending.indexOf("\n");
    while (newline !== -1) {
      yield pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      newline = pending.indexOf("\n");
    }
  }
  pending += decoder.decode();
  if (pending !== "") yield pending;
}

type Output = { write: (text: string) => void; flush: () => Promise<void> };

function output(): Output {
  let buffer = "";
  const flush = () =>
    new Promise<void>((done) => {
      if (buffer === "") return done();
      const text = buffer;
      buffer = "";
      process.stdout.write(text, () => done());
    });
  return {
    write: (text) => {
      buffer += text;
      if (buffer.length > 65_536) void flush();
    },
    flush,
  };
}

type State = {
  printed: boolean;
  label: string;
  line: number;
  matchedAny: boolean;
};

type SearchJob = {
  label: string;
  lines: AsyncIterable<string>;
  re: { test: RegExp; all: RegExp } | undefined;
  showName: boolean;
  binary: boolean;
};

/** Searches one input. Returns how many lines it selected. */
async function search(
  job: SearchJob,
  o: Options,
  out: Output,
  state: State,
): Promise<number> {
  const { label, lines, re, showName, binary } = job;
  const listing = o.listMatching || o.listNonMatching;
  const quietOutput = o.quiet || listing || o.count;
  let number = 0;
  let selected = 0;
  let afterLeft = 0;
  const before: { n: number; text: string }[] = [];
  const emit = (n: number, text: string, isMatch: boolean, shown?: string) => {
    if (
      o.context &&
      state.printed &&
      (state.label !== label || n !== state.line + 1)
    )
      out.write("--\n");
    const sep = isMatch ? ":" : "-";
    out.write(
      `${showName ? `${label}${sep}` : ""}${o.number ? `${String(n)}${sep}` : ""}${shown ?? text}\n`,
    );
    state.printed = true;
    state.label = label;
    state.line = n;
  };
  for await (const raw of lines) {
    number += 1;
    const text = raw.replace(/\r$/, "");
    const matches = re !== undefined && re.test.test(text);
    if (matches !== o.invert) {
      selected += 1;
      state.matchedAny = true;
      if (o.quiet) {
        await out.flush();
        process.exit(0);
      }
      if (binary && !quietOutput) {
        out.write(`Binary file ${label} matches\n`);
        break;
      }
      if (!quietOutput) {
        if (o.only) {
          if (!o.invert && re !== undefined) {
            for (const found of text.matchAll(re.all)) {
              if (found[0] !== "") emit(number, found[0], true);
            }
          }
        } else {
          for (const earlier of before) emit(earlier.n, earlier.text, false);
          before.length = 0;
          emit(number, raw, true);
        }
        afterLeft = o.after;
      }
      if (listing) break;
      if (selected >= o.max) break;
    } else if (!quietOutput && !o.only) {
      if (afterLeft > 0) {
        emit(number, raw, false);
        afterLeft -= 1;
      } else if (o.before > 0) {
        before.push({ n: number, text: raw });
        if (before.length > o.before) before.shift();
      }
    }
  }
  return selected;
}

const matchesGlob = (name: string, globs: string[]) =>
  globs.some((glob) => globToRegExp(glob).test(name));

/** Every file under `path`, in name order, honouring --include, --exclude and --exclude-dir. */
async function* walk(
  path: string,
  o: Options,
  top: boolean,
): AsyncGenerator<string> {
  const info = await stat(path);
  const name = path.split("/").at(-1) ?? path;
  if (!info.isDirectory()) {
    if (o.include.length > 0 && !matchesGlob(name, o.include)) return;
    if (matchesGlob(name, o.exclude)) return;
    yield path;
    return;
  }
  if (!top && matchesGlob(name, o.excludeDir)) return;
  const entries = (await readdir(path)).sort();
  for (const entry of entries) {
    const child =
      path === "" || path === "."
        ? entry
        : `${path.replace(/[\\/]$/, "")}/${entry}`;
    yield* walk(child, o, false);
  }
}

export async function grep(args: readonly string[]): Promise<number> {
  const fail = (message: string): number => {
    process.stderr.write(`grep: ${message}\n`);
    return 2;
  };
  let o: Options;
  patternFiles.length = 0;
  try {
    o = parse(args);
  } catch (error) {
    if (error instanceof Usage) return fail(error.message);
    throw error;
  }
  for (const file of patternFiles) {
    const found = Bun.file(file);
    if (!(await found.exists()))
      return fail(`${file}: No such file or directory`);
    const text = await found.text();
    o.patterns.push(
      ...(text === "" ? [] : text.replace(/\n$/, "").split("\n")),
    );
  }
  let re: ReturnType<typeof compile>;
  try {
    re = compile(o);
  } catch (error) {
    if (error instanceof Usage) return fail(error.message);
    throw error;
  }

  const out = output();
  const state: State = {
    printed: false,
    label: "",
    line: 0,
    matchedAny: false,
  };
  let errors = false;
  const problem = (message: string) => {
    errors = true;
    if (!o.silent) process.stderr.write(`grep: ${message}\n`);
  };
  const inputs: {
    label: string;
    open: () => AsyncIterable<Uint8Array>;
    path?: string;
  }[] = [];

  if (o.files.length === 0 && !o.recursive) {
    inputs.push({ label: "(standard input)", open: () => Bun.stdin.stream() });
  } else {
    for (const operand of o.files.length === 0 ? ["."] : o.files) {
      if (operand === "-") {
        inputs.push({
          label: "(standard input)",
          open: () => Bun.stdin.stream(),
        });
        continue;
      }
      try {
        const info = await stat(operand);
        if (info.isDirectory()) {
          if (!o.recursive) {
            problem(`${operand}: Is a directory`);
            continue;
          }
          for await (const file of walk(operand, o, true)) {
            const label =
              o.files.length === 0 ? file.replace(/^\.\//, "") : file;
            inputs.push({
              label,
              open: () => Bun.file(file).stream(),
              path: file,
            });
          }
        } else {
          inputs.push({
            label: operand,
            open: () => Bun.file(operand).stream(),
            path: operand,
          });
        }
      } catch {
        problem(`${operand}: No such file or directory`);
      }
    }
  }

  const showName = o.withName ?? (inputs.length > 1 || o.recursive);
  for (const input of inputs) {
    let binary = false;
    if (input.path !== undefined) {
      try {
        const head = new Uint8Array(
          await Bun.file(input.path).slice(0, 8192).arrayBuffer(),
        );
        binary = head.includes(0);
      } catch {
        problem(`${input.label}: No such file or directory`);
        continue;
      }
      if (binary && o.skipBinary) continue;
    }
    const chunks = input.open();
    const selected = await search(
      { label: input.label, lines: linesOf(chunks), re, showName, binary },
      o,
      out,
      state,
    );
    if (o.count)
      out.write(`${showName ? `${input.label}:` : ""}${String(selected)}\n`);
    if (o.listMatching && selected > 0) out.write(`${input.label}\n`);
    if (o.listNonMatching && selected === 0) out.write(`${input.label}\n`);
  }
  await out.flush();
  if (errors && !(o.quiet && state.matchedAny)) return 2;
  return state.matchedAny ? 0 : 1;
}
