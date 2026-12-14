// A path glob over `/`-separated relative paths: `**` spans directories, `*` and `?` stay inside
// one segment, `{a,b}` is either branch. A pattern without `/` is matched against the base name, so
// `*.ts` finds TypeScript files at any depth, as most file finders do.
//
// The model writes the pattern and the hub runs it in its own process, so a match is a walk of the
// pattern's states over the path, in time the product of their lengths: a regular expression
// backtracks exponentially on a run of `*`s, and nothing can interrupt it.

// A brace expansion past this many branches is refused rather than matched.
const MAX_ALTERNATIVES = 256;

/** Each pattern the braces of `pattern` expand to; `}` and `,` outside braces are themselves. */
function alternatives(pattern: string): string[] {
  let at = 0;
  // The branches of a sequence up to its end, or inside braces up to an unclosed `,` or `}`.
  const sequence = (inside: boolean): string[] => {
    let out = [""];
    while (at < pattern.length) {
      const c = pattern.charAt(at);
      if (inside && (c === "," || c === "}")) return out;
      at++;
      if (c !== "{") {
        out = out.map((head) => head + c);
        continue;
      }
      const branches: string[] = [];
      for (;;) {
        branches.push(...sequence(true));
        if (at >= pattern.length)
          throw new Error(`unclosed { in glob: ${pattern}`);
        at++;
        if (pattern.charAt(at - 1) === "}") break;
      }
      out = out.flatMap((head) => branches.map((branch) => head + branch));
      if (out.length > MAX_ALTERNATIVES)
        throw new Error(
          `glob ${pattern} expands to more than ${String(MAX_ALTERNATIVES)} patterns`,
        );
    }
    return out;
  };
  return sequence(false);
}

type Token =
  | { readonly kind: "char"; readonly char: string }
  /** `?`: one character inside a segment. */
  | { readonly kind: "one" }
  /** `*`: any characters inside a segment. */
  | { readonly kind: "star" }
  /** `**`: any characters. */
  | { readonly kind: "any" }
  /** `**\/`: nothing, or any characters that end with `/`. */
  | { readonly kind: "dirs" };

function tokens(pattern: string): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    if (c === "*" && pattern.charAt(i + 1) === "*") {
      i++;
      if (pattern.charAt(i + 1) === "/") {
        i++;
        out.push({ kind: "dirs" });
      } else out.push({ kind: "any" });
    } else if (c === "*") out.push({ kind: "star" });
    else if (c === "?") out.push({ kind: "one" });
    else out.push({ kind: "char", char: c });
  }
  return out;
}

// A state is the index of the next token, or for a `**/` part way through its directories,
// `-(index + 1)`: inside it, the walk may leave only on a `/`.
const inside = (index: number): number => -(index + 1);

function closure(pattern: readonly Token[], states: Set<number>): Set<number> {
  const pending = [...states];
  for (let state = pending.pop(); state !== undefined; state = pending.pop()) {
    const kind = state >= 0 ? pattern[state]?.kind : undefined;
    if (
      (kind === "star" || kind === "any" || kind === "dirs") &&
      !states.has(state + 1)
    ) {
      states.add(state + 1);
      pending.push(state + 1);
    }
  }
  return states;
}

function step(
  pattern: readonly Token[],
  state: number,
  c: string,
  next: Set<number>,
): void {
  if (state < 0) {
    next.add(state);
    if (c === "/") next.add(-state);
    return;
  }
  const token = pattern[state];
  switch (token?.kind) {
    case "char":
      if (c === token.char) next.add(state + 1);
      return;
    case "one":
      if (c !== "/") next.add(state + 1);
      return;
    case "star":
      if (c !== "/") next.add(state);
      return;
    case "any":
      next.add(state);
      return;
    case "dirs":
      next.add(inside(state));
      if (c === "/") next.add(state + 1);
      return;
    case undefined:
      return;
  }
}

function matches(pattern: readonly Token[], text: string): boolean {
  let states = closure(pattern, new Set([0]));
  for (const c of text) {
    const next = new Set<number>();
    for (const state of states) step(pattern, state, c, next);
    if (next.size === 0) return false;
    states = closure(pattern, next);
  }
  return states.has(pattern.length);
}

export type PathMatcher = (relativePath: string) => boolean;

export function globMatcher(pattern: string): PathMatcher {
  const compiled = alternatives(pattern).map(tokens);
  const test = (text: string) => compiled.some((one) => matches(one, text));
  if (pattern.includes("/")) return test;
  return (path) => test(path.slice(path.lastIndexOf("/") + 1));
}
