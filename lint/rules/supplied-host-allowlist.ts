import type { Operand, Rule } from "../rule.ts";

const ALLOWED: ReadonlySet<string> = new Set([
  "design",
  "designs",
  "mockupFrame",
  "commentCard",
  "earlierAnswer",
  "documents",
  "designConcepts",
  "credentials",
]);

const unwrap = (operand: Operand | null | undefined): Operand | undefined => {
  if (!operand) return undefined;
  if (
    operand.type === "TSAsExpression" ||
    operand.type === "TSSatisfiesExpression" ||
    operand.type === "TSNonNullExpression"
  )
    return unwrap(operand.expression);
  return operand;
};

// Guards SUPPLIED in screen-question.tsx so new host capabilities require an explicit allowlist update.
const rule: Rule = {
  create: (context) => ({
    VariableDeclarator(node) {
      if (node.id?.type !== "Identifier" || node.id.name !== "SUPPLIED") return;
      const init = unwrap(node.init);
      if (
        init?.type !== "NewExpression" ||
        init.callee?.type !== "Identifier" ||
        init.callee.name !== "Set"
      )
        return;
      const firstArg = unwrap(init.arguments?.[0]);
      if (firstArg?.type !== "ArrayExpression") return;
      for (const element of firstArg.elements ?? []) {
        if (
          element?.type === "Literal" &&
          typeof element.value === "string" &&
          !ALLOWED.has(element.value)
        )
          context.report({
            node: element,
            message: `Host capability "${element.value}" is not in the SUPPLIED allowlist.`,
          });
      }
    },
  }),
};
export default rule;
