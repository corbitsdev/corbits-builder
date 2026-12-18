import { readdirSync } from "node:fs";
import path from "node:path";
import { toPosix, type Node, type Rule } from "../rule.ts";

const ALLOWED_ENTRIES = new Set([
  "package.json",
  "plugin.ts",
  "README.md",
  "prompt.md",
  "skills",
  "assets",
  "src",
  "node_modules",
]);

const ALLOWED_LIST =
  "package.json, plugin.ts, README.md, prompt.md, skills/, assets/, src/";

const pluginDirFor = (
  filename: string | undefined,
  cwd: string | undefined,
): { pluginName: string; pluginDir: string } | undefined => {
  if (!filename) return undefined;
  const absFile = cwd ? path.resolve(cwd, filename) : path.resolve(filename);
  if (cwd) {
    const rel = toPosix(path.relative(cwd, absFile));
    const match = /^plugins\/([^/]+)\/plugin\.ts$/.exec(rel);
    if (match?.[1]) {
      return { pluginName: match[1], pluginDir: path.dirname(absFile) };
    }
    if (!rel.startsWith("../") && rel !== "..") return undefined;
  }
  const match = /\/plugins\/([^/]+)\/plugin\.ts$/.exec(toPosix(absFile));
  if (match?.[1]) {
    return { pluginName: match[1], pluginDir: path.dirname(absFile) };
  }
  return undefined;
};

// Enforces the uniform top-level directory layout for every plugin under plugins/<name>/.
const rule: Rule = {
  create: (context): Record<string, (node: Node) => void> => {
    const location = pluginDirFor(context.filename, context.cwd);
    if (!location) return {};
    return {
      Program: (node) => {
        let entries: string[];
        try {
          entries = readdirSync(location.pluginDir).sort();
        } catch {
          return;
        }
        if (!entries.includes("package.json")) {
          context.report({
            node,
            message: `plugins/${location.pluginName} is missing required package.json.`,
          });
        }
        for (const entry of entries) {
          if (entry.startsWith(".")) continue;
          if (!ALLOWED_ENTRIES.has(entry)) {
            context.report({
              node,
              message: `plugins/${location.pluginName}/${entry} is not allowed at a plugin root. Allowed top-level entries: ${ALLOWED_LIST}.`,
            });
          }
        }
      },
    };
  },
};
export default rule;
