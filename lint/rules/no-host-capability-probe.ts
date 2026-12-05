import type { Operand, Rule } from "../rule.ts";

const MESSAGE =
  "Read host capabilities through screen-question.tsx rather than probing *.host.includes(...) directly.";

const unwrapChain = (operand: Operand | undefined): Operand | undefined =>
  operand?.type === "ChainExpression"
    ? unwrapChain(operand.expression)
    : operand;

const isIncludesOnHost = (callee: Operand | undefined): boolean => {
  const member = unwrapChain(callee);
  if (
    member?.type !== "MemberExpression" ||
    member.computed === true ||
    member.property?.name !== "includes"
  )
    return false;
  const target = unwrapChain(member.object);
  return (
    target?.type === "MemberExpression" &&
    target.computed !== true &&
    target.property?.name === "host"
  );
};

// Keeps host-capability dispatch centralized in screen-question.tsx rather than scattered probes.
const rule: Rule = {
  create: (context) => ({
    CallExpression(node) {
      if (isIncludesOnHost(node.callee))
        context.report({ node, message: MESSAGE });
    },
  }),
};
export default rule;
