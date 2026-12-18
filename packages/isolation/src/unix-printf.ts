// printf for Windows, where Bun's shell has none. Run through unix-tools.ts as `printf FORMAT [ARG...]`.
// It follows the shell builtin: the format is reused while arguments remain, `\n`-style escapes are
// read in the format, and `%b` reads them in an argument. Conversions: %s %b %c %d %i %u %o %x %X
// %e %E %f %F %g %G and %%, with flags `-+ #0`, a width and a precision (either may be `*`).

const SIMPLE_ESCAPES: Record<string, string> = {
  a: "\x07",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  "'": "'",
  '"': '"',
  "?": "?",
};

type Escaped = { text: string; next: number; stop: boolean };

/** The escape that starts at `at` (the character after a backslash), as text and where to go on. */
function escapeAt(
  source: string,
  at: number,
  octalNeedsZero: boolean,
): Escaped {
  const c = source.charAt(at);
  if (c === "c") return { text: "", next: at + 1, stop: true };
  const simple = SIMPLE_ESCAPES[c];
  if (simple !== undefined) return { text: simple, next: at + 1, stop: false };
  if (c === "x") {
    const hex = /^[0-9a-fA-F]{1,2}/.exec(source.slice(at + 1));
    if (hex !== null)
      return {
        text: String.fromCharCode(parseInt(hex[0], 16)),
        next: at + 1 + hex[0].length,
        stop: false,
      };
  }
  if (c === "u" || c === "U") {
    const width = c === "u" ? 4 : 8;
    const hex = new RegExp(`^[0-9a-fA-F]{1,${String(width)}}`).exec(
      source.slice(at + 1),
    );
    if (hex !== null)
      return {
        text: String.fromCodePoint(parseInt(hex[0], 16)),
        next: at + 1 + hex[0].length,
        stop: false,
      };
  }
  // In a %b argument octal needs a leading 0 (`\0NNN`); in the format `\NNN` is enough.
  const octal = (octalNeedsZero ? /^0[0-7]{0,3}/ : /^[0-7]{1,3}/).exec(
    source.slice(at),
  );
  if (octal !== null) {
    const digits = octalNeedsZero ? octal[0].slice(1) : octal[0];
    return {
      text: String.fromCharCode(parseInt(digits === "" ? "0" : digits, 8)),
      next: at + octal[0].length,
      stop: false,
    };
  }
  return { text: `\\${c}`, next: at + 1, stop: false };
}

/** An argument of %b: backslash escapes read, and `\c` ends all output. */
function expandEscapes(value: string): { text: string; stop: boolean } {
  let out = "";
  let at = 0;
  while (at < value.length) {
    const c = value.charAt(at);
    if (c !== "\\") {
      out += c;
      at += 1;
      continue;
    }
    const escape = escapeAt(value, at + 1, true);
    out += escape.text;
    if (escape.stop) return { text: out, stop: true };
    at = escape.next;
  }
  return { text: out, stop: false };
}

type Spec = {
  left: boolean;
  plus: boolean;
  space: boolean;
  alternate: boolean;
  zero: boolean;
  width: number | undefined;
  precision: number | undefined;
};

function pad(text: string, spec: Spec, numeric = false): string {
  const width = spec.width ?? 0;
  if (text.length >= width) return text;
  if (spec.left) return text.padEnd(width);
  if (numeric && spec.zero) {
    const sign = /^[+\- ]/.test(text) ? text.charAt(0) : "";
    const prefix = /^[+\- ]?0[xX]/.test(text)
      ? text.slice(sign.length, sign.length + 2)
      : "";
    const rest = text.slice(sign.length + prefix.length);
    return `${sign}${prefix}${rest.padStart(width - sign.length - prefix.length, "0")}`;
  }
  return text.padStart(width);
}

/** Exponent with at least two digits, as C prints it (`1.5e+00`, not `1.5e+0`). */
function cExponent(text: string): string {
  return text.replace(/e([+-])(\d)$/, "e$10$2");
}

function formatFloat(value: number, conversion: string, spec: Spec): string {
  const upper = conversion === conversion.toUpperCase();
  let body: string;
  if (!Number.isFinite(value)) {
    body = Number.isNaN(value) ? "nan" : "inf";
  } else {
    const magnitude = Math.abs(value);
    const lower = conversion.toLowerCase();
    if (lower === "f") body = magnitude.toFixed(spec.precision ?? 6);
    else if (lower === "e")
      body = cExponent(magnitude.toExponential(spec.precision ?? 6));
    else {
      const precision = Math.max(1, spec.precision ?? 6);
      const exponent = magnitude === 0 ? 0 : Math.floor(Math.log10(magnitude));
      const text =
        exponent < -4 || exponent >= precision
          ? cExponent(magnitude.toExponential(precision - 1))
          : magnitude.toFixed(Math.max(0, precision - 1 - exponent));
      body = spec.alternate
        ? text
        : text.replace(/(\.\d*?)0+(e|$)/, "$1$2").replace(/\.(e|$)/, "$1");
    }
  }
  if (upper) body = body.toUpperCase();
  const negative = value < 0 || Object.is(value, -0);
  const sign = negative ? "-" : spec.plus ? "+" : spec.space ? " " : "";
  return pad(
    `${sign}${body}`,
    Number.isFinite(value) ? spec : { ...spec, zero: false },
    true,
  );
}

function formatInteger(value: bigint, conversion: string, spec: Spec): string {
  let digits: string;
  let negative = false;
  if (conversion === "d" || conversion === "i") {
    negative = value < 0n;
    digits = (negative ? -value : value).toString();
  } else {
    // Unsigned conversions show a negative number as its 64-bit two's complement.
    const unsigned = value < 0n ? value + (1n << 64n) : value;
    const radix = conversion === "o" ? 8 : conversion === "u" ? 10 : 16;
    digits = unsigned.toString(radix);
    if (conversion === "X") digits = digits.toUpperCase();
  }
  if (spec.precision !== undefined)
    digits = digits.padStart(spec.precision, "0");
  if (spec.precision === 0 && value === 0n) digits = "";
  let prefix = "";
  if (spec.alternate && value !== 0n) {
    if (conversion === "x") prefix = "0x";
    else if (conversion === "X") prefix = "0X";
    else if (conversion === "o" && !digits.startsWith("0"))
      digits = `0${digits}`;
  }
  const sign = negative
    ? "-"
    : conversion === "d" || conversion === "i"
      ? spec.plus
        ? "+"
        : spec.space
          ? " "
          : ""
      : "";
  return pad(
    `${sign}${prefix}${digits}`,
    spec.precision !== undefined ? { ...spec, zero: false } : spec,
    true,
  );
}

export type PrintfResult = { output: string; status: number };

/** printf's output for `args`, whose first item is the format. */
export function printf(raw: readonly string[]): PrintfResult {
  const args = raw[0] === "--" ? raw.slice(1) : raw;
  const [format, ...values] = args;
  if (format === undefined) return { output: "", status: 2 };
  let status = 0;
  let next = 0;
  let out = "";
  let stopped = false;
  const take = (): string | undefined => {
    const value = values[next];
    if (value !== undefined) next += 1;
    return value;
  };
  const number = (raw: string | undefined): bigint => {
    if (raw === undefined || raw === "") return 0n;
    if (raw.startsWith("'") || raw.startsWith('"'))
      return BigInt(raw.codePointAt(1) ?? 0);
    if (/^[+-]?(0[xX][0-9a-fA-F]+|0[0-7]*|[1-9][0-9]*)$/.test(raw)) {
      const negative = raw.startsWith("-");
      const body = raw.replace(/^[+-]/, "");
      const value =
        body.startsWith("0") && body.length > 1 && !/^0[xX]/.test(body)
          ? BigInt(`0o${body.slice(1)}`)
          : BigInt(body);
      return negative ? -value : value;
    }
    process.stderr.write(`printf: ${raw}: invalid number\n`);
    status = 1;
    return 0n;
  };
  const float = (raw: string | undefined): number => {
    if (raw === undefined || raw === "") return 0;
    if (raw.startsWith("'") || raw.startsWith('"'))
      return raw.codePointAt(1) ?? 0;
    const value = Number(raw);
    if (Number.isNaN(value) && !/^[+-]?nan$/i.test(raw)) {
      process.stderr.write(`printf: ${raw}: invalid number\n`);
      status = 1;
      return 0;
    }
    return value;
  };

  const once = () => {
    const startedAt = next;
    let at = 0;
    while (at < format.length && !stopped) {
      const c = format.charAt(at);
      if (c === "\\") {
        const escape = escapeAt(format, at + 1, false);
        out += escape.text;
        if (escape.stop) stopped = true;
        at = escape.next;
        continue;
      }
      if (c !== "%") {
        out += c;
        at += 1;
        continue;
      }
      at += 1;
      const spec: Spec = {
        left: false,
        plus: false,
        space: false,
        alternate: false,
        zero: false,
        width: undefined,
        precision: undefined,
      };
      for (;;) {
        const flag = format.charAt(at);
        if (flag === "-") spec.left = true;
        else if (flag === "+") spec.plus = true;
        else if (flag === " ") spec.space = true;
        else if (flag === "#") spec.alternate = true;
        else if (flag === "0") spec.zero = true;
        else if (flag !== "'") break;
        at += 1;
      }
      if (format.charAt(at) === "*") {
        const width = Number(number(take()));
        if (width < 0) spec.left = true;
        spec.width = Math.abs(width);
        at += 1;
      } else {
        const width = /^\d+/.exec(format.slice(at));
        if (width !== null) {
          spec.width = Number(width[0]);
          at += width[0].length;
        }
      }
      if (format.charAt(at) === ".") {
        at += 1;
        if (format.charAt(at) === "*") {
          const precision = Number(number(take()));
          spec.precision = precision < 0 ? undefined : precision;
          at += 1;
        } else {
          const precision = /^\d*/.exec(format.slice(at));
          spec.precision = Number(precision?.[0] ?? "") || 0;
          at += precision?.[0].length ?? 0;
        }
      }
      const conversion = format.charAt(at);
      at += 1;
      if (conversion === "%") {
        out += "%";
      } else if (conversion === "s") {
        const text = take() ?? "";
        out += pad(
          spec.precision === undefined ? text : text.slice(0, spec.precision),
          spec,
        );
      } else if (conversion === "b") {
        const expanded = expandEscapes(take() ?? "");
        out += pad(
          spec.precision === undefined
            ? expanded.text
            : expanded.text.slice(0, spec.precision),
          spec,
        );
        if (expanded.stop) stopped = true;
      } else if (conversion === "c") {
        out += pad(Array.from(take() ?? "")[0] ?? "", spec);
      } else if ("diuoxX".includes(conversion) && conversion !== "") {
        out += formatInteger(number(take()), conversion, spec);
      } else if ("eEfFgGaA".includes(conversion) && conversion !== "") {
        out += formatFloat(float(take()), conversion, spec);
      } else {
        process.stderr.write(
          `printf: \`${conversion}': invalid format character\n`,
        );
        status = 1;
        stopped = true;
      }
    }
    return next - startedAt;
  };

  // The format is read again for as long as arguments are left, unless it used none.
  let used = once();
  while (!stopped && next < values.length && used > 0) used = once();
  return { output: out, status };
}
