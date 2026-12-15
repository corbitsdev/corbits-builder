import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Rule } from "../rule.ts";

const VIEW_SUFFIX = ".view.tsx";

const importedBySiblingView = (dir: string, base: string): boolean => {
  const specifiers = [`"./${base}.view.tsx"`, `"./${base}.view"`];
  return readdirSync(dir)
    .filter(
      (entry) => entry.endsWith(VIEW_SUFFIX) && entry !== base + VIEW_SUFFIX,
    )
    .some((entry) => {
      const source = readFileSync(path.join(dir, entry), "utf8");
      return specifiers.some((specifier) => source.includes(specifier));
    });
};

// Every view is photographed in Storybook: by its own sibling story, or, for a sub-view, through
// the sibling view that renders it.
const rule: Rule = {
  create: (context) => {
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
