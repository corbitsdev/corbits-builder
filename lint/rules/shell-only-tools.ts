import path from "node:path";
import type { Rule } from "../rule.ts";

// Every agent capability in Builder runs through the sandbox `builder` CLI via the single `shell`
// tool registered inside packages/ai/src/agent.ts. Adding extra native LLM tools creates split
// contracts between sandboxed CLI commands and direct tool calls.
const ALLOWED_FILES = new Set(["packages/ai/src/agent.ts"]);
const IN_TEST = /(^|\/)[^/]+\.test\.tsx?$|^test\//;
const FORBIDDEN_CALLS = new Set(["defineTool", "createToolsFromHandlers"]);

type CalleeNode = {
  type?: string;
  name?: string;
  computed?: boolean;
  property?: { type?: string; name?: string; value?: unknown };
};

type CallNode = {
  type?: string;
  name?: string;
  callee?: CalleeNode;
};

type ImportSpecifierNode = {
  type?: string;
  imported?: { type?: string; name?: string; value?: unknown };
  local?: { type?: string; name?: string };
};

type ImportNode = {
  type?: string;
  specifiers?: ImportSpecifierNode[];
};

const calledName = (callee: CalleeNode | undefined): string | undefined => {
  if (!callee) return undefined;
  if (callee.type === "Identifier" && typeof callee.name === "string")
    return callee.name;
  if (callee.type === "MemberExpression") {
    if (
      !callee.computed &&
      callee.property?.type === "Identifier" &&
      typeof callee.property.name === "string"
    ) {
      return callee.property.name;
    }
    if (
      callee.computed &&
      callee.property?.type === "Literal" &&
      typeof callee.property.value === "string"
    ) {
      return callee.property.value;
    }
  }
  return undefined;
};

const importedName = (specifier: ImportSpecifierNode): string | undefined => {
  if (specifier.type !== "ImportSpecifier") return undefined;
  if (typeof specifier.imported?.name === "string")
    return specifier.imported.name;
  if (typeof specifier.imported?.value === "string")
    return specifier.imported.value;
  return undefined;
};

const isAllowed = (filename: string | undefined, cwd: string | undefined) => {
  if (!filename) return false;
  const toPosix = (value: string) => value.replaceAll("\\", "/");
  const root = cwd ? toPosix(cwd) : "/";
  const relative = path.posix.relative(
    root,
    path.posix.resolve(root, toPosix(filename)),
  );
  return ALLOWED_FILES.has(relative) || IN_TEST.test(relative);
};

const rule: Rule = {
  create: (context) => {
    if (isAllowed(context.filename, context.cwd)) return {};
    return {
      CallExpression(node: CallNode) {
        const name = calledName(node.callee);
        if (name && FORBIDDEN_CALLS.has(name)) {
          context.report({
            node,
            message: `Agents stay shell-only via the builder CLI. Do not call ${name}() outside packages/ai/src/agent.ts.`,
          });
        }
      },
      ImportDeclaration(node: ImportNode) {
        for (const specifier of node.specifiers ?? []) {
          const name = importedName(specifier);
          if (name && FORBIDDEN_CALLS.has(name)) {
            context.report({
              node: specifier,
              message: `Agents stay shell-only via the builder CLI. Do not import ${name} outside packages/ai/src/agent.ts.`,
            });
          }
        }
      },
    };
  },
};

export default rule;
