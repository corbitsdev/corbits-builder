import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { defineWorkspaceInputs } from "@corbits-builder/plugin";
import {
  afterQuoted,
  customProperties,
  ESCAPE,
  rules,
} from "@corbits-builder/schemas/stylesheet";

const STYLES = join(".builder", "designs", "styles.css");
const MAP = "styles-map.md";
const SCHEMES = [":root", ".dark"];
// A class as its selector spells it, by the grammar of a CSS identifier: it may start with two
// hyphens, and holds letters of any script and escapes such as \: or \31 beside ASCII names.
const CLASS = new RegExp(
  String.raw`\.((?:--|-?(?:[_a-zA-Z\u0080-\u{10FFFF}]|${ESCAPE}))(?:[\w\u0080-\u{10FFFF}-]|${ESCAPE})*)`,
  "uy",
);
// An escape or a quoted string, which keep their whitespace, or a run of whitespace. The one
// whitespace that ends a hex escape is part of the escape: without it the next character joins it.
const VALUE_PART = new RegExp(
  String.raw`${ESCAPE}|\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|(\s+)`,
  "g",
);
const ANCHOR_LINES = 6;

type ClassName = { name: string; at: number };

// Each class a selector names, with where its dot is. A quoted string and an attribute selector
// name none, whatever they hold.
function classNames(selector: string) {
  const names: ClassName[] = [];
  let attribute = false;
  let at = 0;
  while (at < selector.length) {
    const char = selector[at];
    if (char === '"' || char === "'") {
      at = afterQuoted(selector, at);
      continue;
    }
    if (char === "\\") {
      at += 2;
      continue;
    }
    if (!attribute) {
      CLASS.lastIndex = at;
      const name = CLASS.exec(selector)?.[1];
      if (name !== undefined) {
        names.push({ name, at });
        at = CLASS.lastIndex;
        continue;
      }
    }
    if (char === "[") attribute = true;
    if (char === "]") attribute = false;
    at += 1;
  }
  return names;
}

// Each class a rule's selector names, at any depth, with the 1-based line of the first rule that
// names it.
function classLines(css: string) {
  const classes = new Map<string, number>();
  let line = 1;
  let counted = 0;
  for (const { start, prelude } of rules(css)) {
    if (prelude.trimStart().startsWith("@")) continue;
    for (const { name, at } of classNames(prelude)) {
      if (classes.has(name)) continue;
      const offset = start + at;
      line += css.slice(counted, offset).split("\n").length - 1;
      counted = offset;
      classes.set(name, line);
    }
  }
  return classes;
}

/**
 * What a designer looks up in the stylesheet before it edits it: each scheme's tokens, where each
 * class starts, and the last lines, which an edit that adds rules at the end matches.
 */
export function stylesOutline(css: string) {
  const lines = css.trimEnd().split("\n");
  const tokens = new Map<string, ReadonlyMap<string, string>>();
  for (const scheme of SCHEMES) {
    const properties = customProperties(css, scheme);
    if (properties !== undefined) tokens.set(scheme, properties);
  }
  return {
    lines: lines.length,
    tokens,
    classes: classLines(css),
    anchor: lines.slice(-ANCHOR_LINES).join("\n"),
  };
}

// A token's value on one line, with the whitespace inside its escapes and quoted strings kept.
function onOneLine(value: string) {
  return value.replace(VALUE_PART, (part, space?: string) => {
    if (space === undefined) return part;
    return " ";
  });
}

export function stylesMap(css: string) {
  const { lines, tokens, classes, anchor } = stylesOutline(css);
  const map = [
    `# designs/styles.css when this workspace opened: ${lines} lines`,
    "",
    "A line number here moves when the file changes above it.",
  ];
  for (const [scheme, properties] of tokens) {
    map.push("", `## Tokens in ${scheme}`, "```css");
    for (const [name, value] of properties)
      map.push(`--${name}: ${onOneLine(value)};`);
    map.push("```");
  }
  map.push(
    "",
    "## Classes, each with the line of its first rule",
    [...classes].map(([name, line]) => `.${name} ${line}`).join(", "),
    "",
    `## Last ${ANCHOR_LINES} lines, the text to match when adding product rules at the end`,
    "```css",
    anchor,
    "```",
    "",
  );
  return map.join("\n");
}

// The workspace's stylesheet, or undefined while it holds none. The agent writes the workspace and
// can swap a folder or the file while this reads, so the checks are made on the file already open:
// it is opened without following a symlink, no folder on the way is one, and the path still names
// the file that was opened. The map never holds a file from outside the workspace. O_NONBLOCK keeps
// a pipe in the stylesheet's place from blocking the open while it waits for a writer.
async function readStyles(workspace: string) {
  const target = join(workspace, STYLES);
  let file;
  try {
    file = await open(
      target,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const opened = await file.stat();
    if (!opened.isFile()) return undefined;
    if (
      (await realpath(dirname(target))) !==
      dirname(join(await realpath(workspace), STYLES))
    )
      return undefined;
    const named = await lstat(target);
    if (named.dev !== opened.dev || named.ino !== opened.ino) return undefined;
    return await file.readFile("utf8");
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" ||
        error.code === "ELOOP" ||
        error.code === "ENOTDIR")
    )
      return undefined;
    throw error;
  } finally {
    await file?.close();
  }
}

export default defineWorkspaceInputs(async (workspace) => {
  const css = await readStyles(workspace);
  if (css === undefined) return {};
  return { [MAP]: stylesMap(css) };
});
