import { type } from "arktype";

/**
 * A rule of a stylesheet: where its prelude starts, the prelude, and the declarations its own body
 * holds, all without comments.
 */
export const StylesheetRule = type({
  start: "number",
  prelude: "string",
  declarations: "string[]",
});
export type StylesheetRule = typeof StylesheetRule.infer;

const CLOSERS = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
]);
/**
 * An escape in a CSS identifier: a code point in up to six hex digits and the one whitespace that
 * may end it, or any other character.
 */
export const ESCAPE = String.raw`\\(?:[0-9a-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\n\r\f0-9a-fA-F])`;
// A custom property's declaration: its name without the leading dashes, then its value. The name
// follows the grammar of a CSS identifier, so it holds letters of any script and escapes.
const CUSTOM_PROPERTY = new RegExp(
  String.raw`^\s*--((?:[\w\u0080-\u{10FFFF}-]|${ESCAPE})+)\s*:([\s\S]*)$`,
  "u",
);
// A url() whose address is not a quoted string. It runs to the first parenthesis that is not
// escaped, and a bracket, a brace or a comment mark before that is the address's own text.
const UNQUOTED_URL =
  /(?<![\w\u0080-\u{10FFFF}-])url\(\s*(?![\s"'])(?:\\[\s\S]|[^\\)])*\)?/iuy;
// An escape or a quoted string, which keep their whitespace, or a run of whitespace. The one
// whitespace that ends a hex escape is part of the escape: without it the next character joins it.
const VALUE_PART = new RegExp(
  String.raw`${ESCAPE}|\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|(\s+)`,
  "g",
);

/** Keeps a CSS value on one line for map output without altering escapes or quoted strings. */
export function onOneLine(value: string) {
  return value.replace(VALUE_PART, (part, space?: string) => {
    if (space === undefined) return part;
    return " ";
  });
}

const isQuote = (char: string | undefined) => char === '"' || char === "'";

// The index after the unquoted url() that starts at this one, or undefined when none does.
function afterUrl(css: string, start: number) {
  UNQUOTED_URL.lastIndex = start;
  if (!UNQUOTED_URL.test(css)) return undefined;
  return UNQUOTED_URL.lastIndex;
}

/** The index after the quoted string that opens at this one, whatever the string holds. */
export function afterQuoted(css: string, open: number) {
  let at = open + 1;
  while (at < css.length && css[at] !== css[open]) {
    if (css[at] === "\\") at += 1;
    at += 1;
  }
  return at + 1;
}

// The index after the block that opens at this one with a parenthesis, a bracket or a brace, past
// every block, quoted string and unquoted url() it holds.
function afterBlock(css: string, open: number) {
  const closers = [CLOSERS.get(css.charAt(open))];
  let at = open + 1;
  while (at < css.length && closers.length > 0) {
    const char = css.charAt(at);
    if (isQuote(char)) {
      at = afterQuoted(css, at);
      continue;
    }
    if (char === "\\") {
      at += 2;
      continue;
    }
    const url = afterUrl(css, at);
    if (url !== undefined) {
      at = url;
      continue;
    }
    const closer = CLOSERS.get(char);
    if (closer !== undefined) closers.push(closer);
    else if (char === closers.at(-1)) closers.pop();
    at += 1;
  }
  return at;
}

// The stylesheet with each comment turned to spaces, so every offset keeps its line. A comment mark
// inside a quoted string or an unquoted url() is its own text.
function withoutComments(css: string) {
  const parts: string[] = [];
  let at = 0;
  while (at < css.length) {
    if (css.startsWith("/*", at)) {
      const close = css.indexOf("*/", at + 2);
      let end = css.length;
      if (close !== -1) end = close + 2;
      parts.push(css.slice(at, end).replace(/[^\n]/g, " "));
      at = end;
      continue;
    }
    let end = afterUrl(css, at) ?? at + 1;
    if (isQuote(css[at])) end = afterQuoted(css, at);
    else if (css[at] === "\\") end = at + 2;
    parts.push(css.slice(at, end));
    at = end;
  }
  return parts.join("");
}

/**
 * Each rule of the stylesheet at any depth, in the order they open. A brace or a semicolon in a
 * quoted string, a comment, an escape, an unquoted url(), a block in parentheses or brackets, or a
 * block in braces that is a custom property's value opens and ends nothing.
 */
export function rules(css: string) {
  const bare = withoutComments(css);
  const found: StylesheetRule[] = [];
  const open: StylesheetRule[] = [];
  let statement = 0;
  let at = 0;
  while (at < bare.length) {
    const char = bare[at];
    if (isQuote(char)) {
      at = afterQuoted(bare, at);
      continue;
    }
    if (char === "\\") {
      at += 2;
      continue;
    }
    const url = afterUrl(bare, at);
    if (url !== undefined) {
      at = url;
      continue;
    }
    if (char === "(" || char === "[") {
      at = afterBlock(bare, at);
      continue;
    }
    if (char === "{" || char === ";" || char === "}") {
      const text = bare.slice(statement, at);
      if (char === "{" && CUSTOM_PROPERTY.test(text)) {
        at = afterBlock(bare, at);
        continue;
      }
      if (char === "{") {
        const rule = { start: statement, prelude: text, declarations: [] };
        found.push(rule);
        open.push(rule);
      } else {
        open.at(-1)?.declarations.push(text);
        if (char === "}") open.pop();
      }
      statement = at + 1;
    }
    at += 1;
  }
  return found;
}

/**
 * The custom properties of the first rule with exactly this selector, by name without the leading
 * dashes; undefined when the stylesheet has no such rule.
 */
export function customProperties(css: string, selector: string) {
  const rule = rules(css).find(({ prelude }) => prelude.trim() === selector);
  if (rule === undefined) return undefined;
  const properties = new Map<string, string>();
  for (const declaration of rule.declarations) {
    const match = CUSTOM_PROPERTY.exec(declaration);
    if (match?.[1] !== undefined && match[2] !== undefined)
      properties.set(match[1], match[2].trim());
  }
  return properties;
}
