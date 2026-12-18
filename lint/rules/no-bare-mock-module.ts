import type { Operand, Rule } from "../rule.ts";

function isMockModuleCallee(callee: Operand | undefined): boolean {
  if (!callee || callee.type !== "MemberExpression") return false;
  const { object, property, computed } = callee;
  if (!object || object.type !== "Identifier" || object.name !== "mock") {
    return false;
  }
  if (!property) return false;
  if (!computed) {
    return property.name === "module";
  }
  return property.value === "module";
}

const rule: Rule = {
  create: (context) => ({
    CallExpression(node) {
      if (!isMockModuleCallee(node.callee)) return;
      context.report({
        node,
        message:
          "Avoid bare mock.module() in tests; Bun leaks module mocks across test files in the same process. Use spyOn or dependency injection instead.",
      });
    },
  }),
};
export default rule;
