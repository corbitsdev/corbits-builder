import type { Operand, Rule } from "../rule.ts";

function isJsonMethodCall(
  node: Operand | null | undefined,
  method: string,
): boolean {
  if (!node || node.type !== "CallExpression") return false;
  const callee = node.callee;
  if (!callee || callee.type !== "MemberExpression") return false;
  const { object, property, computed } = callee;
  if (!object || object.type !== "Identifier" || object.name !== "JSON") {
    return false;
  }
  if (!property) return false;
  if (!computed) return property.name === method;
  return property.value === method;
}

const rule: Rule = {
  create: (context) => ({
    CallExpression(node) {
      if (!isJsonMethodCall(node, "parse")) return;
      const args = node.arguments ?? [];
      if (args.length !== 1) return;
      const inner = args[0];
      if (!isJsonMethodCall(inner, "stringify")) return;
      if ((inner?.arguments?.length ?? 0) !== 1) return;
      context.report({
        node,
        message:
          "Avoid JSON.parse(JSON.stringify(...)) for cloning. Use structuredClone(...) instead.",
      });
    },
  }),
};
export default rule;
