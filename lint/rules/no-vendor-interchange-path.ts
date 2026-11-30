import { onImportSpecifier, type Rule } from "../rule.ts";

const VENDOR_INTERCHANGE_PATH = /vendor\/interchange\/(packages|apps)\//;
const MESSAGE =
  "Import vendored Interchange through @intx/* packages, never by path.";

// Separate from eslint/no-restricted-imports so per-directory import overrides cannot drop it.
const rule: Rule = {
  create: (context) =>
    onImportSpecifier((node, specifier) => {
      if (VENDOR_INTERCHANGE_PATH.test(specifier))
        context.report({ node, message: MESSAGE });
    }),
};
export default rule;
