import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Node, Rule } from "../rule.ts";

const VIEW_SUFFIX = ".view.tsx";

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const stripComments = (source: string): string =>
  source.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match) => (match.startsWith("//") || match.startsWith("/*") ? " " : match),
  );

const hasValueImport = (source: string, base: string): boolean => {
  const stripped = stripComments(source);
  const target = escapeRegex(base);
  const specifier = `["']\\.\\/${target}\\.view(?:\\.tsx)?["']`;
  const clause =
    "(?:[\\w$*]+(?:\\s+as\\s+[\\w$]+)?|\\{[^}]*\\}|[\\w$]+\\s*,\\s*(?:\\*\\s+as\\s+[\\w$]+|\\{[^}]*\\}))";
  const pattern = new RegExp(
    `\\bimport\\s+(?:(?:(type)\\s+)?(${clause})\\s+from\\s+)?${specifier}`,
    "g",
  );
  for (const match of stripped.matchAll(pattern)) {
    if (match[1]) continue;
    const binding = match[2]?.trim();
    if (!binding) return true;
    if (binding.startsWith("{") && binding.endsWith("}")) {
      const items = binding
        .slice(1, -1)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      if (items.length > 0 && items.every((item) => /^type\s+/.test(item))) {
        continue;
      }
    }
    return true;
  }
  return false;
};

const importedBySiblingView = (dir: string, base: string): boolean =>
  readdirSync(dir)
    .filter(
      (entry) => entry.endsWith(VIEW_SUFFIX) && entry !== base + VIEW_SUFFIX,
    )
    .some((entry) =>
      hasValueImport(readFileSync(path.join(dir, entry), "utf8"), base),
    );

// Every view is photographed in Storybook: by its own sibling story, or, for a sub-view, through
// the sibling view that renders it.
const rule: Rule = {
  create: (context): Record<string, (node: Node) => void> => {
    const filename = context.filename;
    if (!filename?.endsWith(VIEW_SUFFIX)) return {};
    const absFile = context.cwd
      ? path.resolve(context.cwd, filename)
      : path.resolve(filename);
    const dir = path.dirname(absFile);
    const base = path.basename(absFile, VIEW_SUFFIX);
    return {
      Program: (node) => {
        if (existsSync(path.join(dir, `${base}.stories.tsx`))) return;
        if (importedBySiblingView(dir, base)) return;
        context.report({
          node,
          message: `${base}${VIEW_SUFFIX} needs a sibling ${base}.stories.tsx, or must be rendered by a sibling view that has one.`,
        });
      },
    };
  },
};
export default rule;
