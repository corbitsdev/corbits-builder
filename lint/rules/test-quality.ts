import type { Node, Operand, Rule } from "../rule.ts";

const DESCRIBE_ROOTS = new Set(["describe", "xdescribe"]);
const DISABLED_ROOTS = new Set(["xit", "xtest", "xdescribe"]);
const TEST_ROOTS = new Set([
  "test",
  "it",
  "describe",
  "xtest",
  "xit",
  "xdescribe",
]);
const BUN_TEST_EXPORTS = new Set([...TEST_ROOTS, "expect"]);
const DISABLED_MODIFIERS = new Set(["skip", "todo", "skipIf", "todoIf"]);
const CURRIED_MODIFIERS = new Set(["each", "if", "skipIf", "todoIf"]);

type TitleScope = {
  tests: Set<string>;
  describes: Set<string>;
};

type ImportSpecifierLike = {
  type?: string;
  importKind?: string;
  imported?: { type?: string; name?: string; value?: unknown };
  local?: { type?: string; name?: string };
};

type ImportDeclarationNode = Node & {
  importKind?: string;
  specifiers?: ImportSpecifierLike[];
};

function propertyNameOf(node: Operand): string | undefined {
  if (!node.property) return undefined;
  if (!node.computed) return node.property.name;
  return typeof node.property.value === "string"
    ? node.property.value
    : undefined;
}

function importedNameOf(spec: ImportSpecifierLike): string | undefined {
  if (!spec.imported) return undefined;
  if (spec.imported.type === "Identifier") return spec.imported.name;
  if (
    spec.imported.type === "Literal" &&
    typeof spec.imported.value === "string"
  ) {
    return spec.imported.value;
  }
  return undefined;
}

function resolveCalleeChain(
  callee: Operand | undefined,
  namedImports: ReadonlyMap<string, string>,
  namespaceImports: ReadonlySet<string>,
): { root: string; modifiers: string[] } | undefined {
  if (!callee) return undefined;
  const parts: string[] = [];
  let current: Operand | undefined = callee;
  while (current?.type === "MemberExpression") {
    const prop = propertyNameOf(current);
    if (prop === undefined) return undefined;
    parts.unshift(prop);
    current = current.object;
  }
  if (current?.type !== "Identifier" || current.name === undefined) {
    return undefined;
  }
  if (namespaceImports.has(current.name)) {
    const [root, ...modifiers] = parts;
    if (root === undefined || !BUN_TEST_EXPORTS.has(root)) return undefined;
    return { root, modifiers };
  }
  const canonical = namedImports.get(current.name);
  if (canonical === undefined || !BUN_TEST_EXPORTS.has(canonical)) {
    return undefined;
  }
  return { root: canonical, modifiers: parts };
}

function staticTitleOf(arg: Operand | null | undefined): string | undefined {
  if (!arg) return undefined;
  if (arg.type === "Literal" && typeof arg.value === "string") {
    return arg.value;
  }
  if (
    arg.type === "TemplateLiteral" &&
    (arg.expressions?.length ?? 0) === 0 &&
    arg.quasis?.length === 1
  ) {
    const quasi = arg.quasis[0];
    return quasi?.value?.cooked ?? quasi?.value?.raw;
  }
  return undefined;
}

const rule: Rule = {
  create: (context) => {
    const namedImports = new Map<string, string>();
    const namespaceImports = new Set<string>();
    const conditionalDepthStack: number[] = [0];
    const scopes: TitleScope[] = [{ tests: new Set(), describes: new Set() }];
    const describeNodes = new Set<Node>();

    const enterFunction = () => {
      conditionalDepthStack.push(0);
    };
    const exitFunction = () => {
      conditionalDepthStack.pop();
    };
    const enterConditional = () => {
      const top = conditionalDepthStack.length - 1;
      conditionalDepthStack[top] = (conditionalDepthStack[top] ?? 0) + 1;
    };
    const exitConditional = () => {
      const top = conditionalDepthStack.length - 1;
      conditionalDepthStack[top] = (conditionalDepthStack[top] ?? 0) - 1;
    };
    const isConditionalLogical = (node: Node) =>
      node.operator === "&&" || node.operator === "||";

    const recordTitleAndScope = (node: Node, root: string) => {
      const title = staticTitleOf(node.arguments?.[0]);
      const currentScope = scopes[scopes.length - 1];
      if (DESCRIBE_ROOTS.has(root)) {
        if (title !== undefined && currentScope !== undefined) {
          if (currentScope.describes.has(title)) {
            context.report({
              node,
              message: `no-identical-title: Duplicate describe title "${title}" in the same scope.`,
            });
          } else {
            currentScope.describes.add(title);
          }
        }
        scopes.push({ tests: new Set(), describes: new Set() });
        describeNodes.add(node);
        return;
      }

      if (title !== undefined && currentScope !== undefined) {
        if (currentScope.tests.has(title)) {
          context.report({
            node,
            message: `no-identical-title: Duplicate test title "${title}" in the same scope.`,
          });
        } else {
          currentScope.tests.add(title);
        }
      }
    };

    return {
      ImportDeclaration(rawNode) {
        const node = rawNode as ImportDeclarationNode;
        if (node.importKind === "type") return;
        if (
          node.source?.type !== "Literal" ||
          node.source.value !== "bun:test"
        ) {
          return;
        }
        for (const spec of node.specifiers ?? []) {
          if (spec.importKind === "type") continue;
          const localName = spec.local?.name;
          if (!localName) continue;
          if (spec.type === "ImportNamespaceSpecifier") {
            namespaceImports.add(localName);
          } else if (spec.type === "ImportSpecifier") {
            const imported = importedNameOf(spec);
            if (imported !== undefined && BUN_TEST_EXPORTS.has(imported)) {
              namedImports.set(localName, imported);
            }
          }
        }
      },
      FunctionDeclaration: enterFunction,
      "FunctionDeclaration:exit": exitFunction,
      FunctionExpression: enterFunction,
      "FunctionExpression:exit": exitFunction,
      ArrowFunctionExpression: enterFunction,
      "ArrowFunctionExpression:exit": exitFunction,
      IfStatement: enterConditional,
      "IfStatement:exit": exitConditional,
      ConditionalExpression: enterConditional,
      "ConditionalExpression:exit": exitConditional,
      SwitchCase: enterConditional,
      "SwitchCase:exit": exitConditional,
      CatchClause: enterConditional,
      "CatchClause:exit": exitConditional,
      LogicalExpression(node) {
        if (isConditionalLogical(node)) enterConditional();
      },
      "LogicalExpression:exit"(node) {
        if (isConditionalLogical(node)) exitConditional();
      },
      CallExpression(node) {
        // Curried parameterized calls like describe.each(t)("a", fn) or describe.if(c)("a", fn)
        // own the title check and describe scope on the outer CallExpression.
        if (node.callee?.type === "CallExpression") {
          const innerChain = resolveCalleeChain(
            node.callee.callee,
            namedImports,
            namespaceImports,
          );
          if (
            !innerChain ||
            !TEST_ROOTS.has(innerChain.root) ||
            !innerChain.modifiers.some((mod) => CURRIED_MODIFIERS.has(mod))
          ) {
            return;
          }
          recordTitleAndScope(node, innerChain.root);
          return;
        }

        const chain = resolveCalleeChain(
          node.callee,
          namedImports,
          namespaceImports,
        );
        if (!chain) return;

        if (chain.root === "expect") {
          const depth =
            conditionalDepthStack[conditionalDepthStack.length - 1] ?? 0;
          if (chain.modifiers.length === 0 && depth > 0) {
            context.report({
              node,
              message:
                "no-conditional-expect: Avoid calling expect() inside conditional branches or catch blocks.",
            });
          }
          return;
        }

        if (chain.modifiers.includes("only")) {
          context.report({
            node,
            message: `no-focused-tests: Remove .only from ${chain.root}.only so the full suite runs.`,
          });
        }

        if (DISABLED_ROOTS.has(chain.root)) {
          context.report({
            node,
            message: `no-disabled-tests: Remove ${chain.root} or delete the test.`,
          });
        } else {
          const disabled = chain.modifiers.find((mod) =>
            DISABLED_MODIFIERS.has(mod),
          );
          if (disabled !== undefined) {
            context.report({
              node,
              message: `no-disabled-tests: Remove .${disabled} from ${chain.root}.${disabled} or delete the test.`,
            });
          }
        }

        // Curried calls defer title checking and describe scoping to the outer CallExpression.
        if (chain.modifiers.some((mod) => CURRIED_MODIFIERS.has(mod))) return;

        recordTitleAndScope(node, chain.root);
      },
      "CallExpression:exit"(node) {
        if (describeNodes.delete(node) && scopes.length > 1) {
          scopes.pop();
        }
      },
    };
  },
};

export default rule;
