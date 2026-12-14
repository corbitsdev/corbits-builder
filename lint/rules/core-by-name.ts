import { onImportSpecifier, type Rule } from "../rule.ts";

// The layer rules live in .dependency-cruiser.cjs, which sees an import only after resolving it.
// An import of Core by its path in node_modules resolves to the same files as its package name, so
// a seam package that reached Core that way would pass them; this rule sees the specifier itself.
const CORE_BY_PATH = /(^|\/)node_modules\/@corbits-experimental(\/|$)/;

const rule: Rule = {
  create: (context) =>
    onImportSpecifier((node, specifier) => {
      if (CORE_BY_PATH.test(specifier))
        context.report({
          node,
          message:
            "Import Corbits Core by its @corbits-experimental/core* package name, never by its path in node_modules.",
        });
    }),
};
export default rule;
