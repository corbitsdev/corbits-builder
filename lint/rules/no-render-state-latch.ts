import type { Node, Operand, Rule } from "../rule.ts";

type FunctionFrame = {
  setters: Set<string>;
  ifStack: Node[];
  callsInIf: { stmt: Node; name: string }[];
};

const IN_TEST_OR_STORY = /(\.test|\.stories|\.testing)\.[cm]?[jt]sx?$/;

function unwrapChain(operand: Operand | undefined): Operand | undefined {
  return operand?.type === "ChainExpression"
    ? unwrapChain(operand.expression)
    : operand;
}

function calleeNameOf(callee: Operand | undefined): string | null {
  const target = unwrapChain(callee);
  if (target?.type === "Identifier") return target.name ?? null;
  if (target?.type === "MemberExpression" && target.computed !== true) {
    return target.property?.name ?? null;
  }
  return null;
}

function isUseStateCall(init: Operand | null | undefined): boolean {
  return (
    init?.type === "CallExpression" && calleeNameOf(init.callee) === "useState"
  );
}

function setterNameOf(id: Operand | undefined): string | null {
  if (id?.type !== "ArrayPattern") return null;
  const second = id.elements?.[1];
  return second?.type === "Identifier" ? (second.name ?? null) : null;
}

// Render-time `if` blocks that call local `useState` setters encode implicit state machines and
// trigger cascading render restarts. Derive the value during render or move the transition to an
// explicit event or reducer instead.
const rule: Rule = {
  create: (context): Record<string, (node: Node) => void> => {
    if (IN_TEST_OR_STORY.test(context.filename ?? "")) return {};
    const frames: FunctionFrame[] = [];

    const enterFunction = () => {
      frames.push({ setters: new Set(), ifStack: [], callsInIf: [] });
    };

    const exitFunction = () => {
      const frame = frames.pop();
      if (frame === undefined || frame.setters.size === 0) return;
      const reported = new Map<Node, Set<string>>();
      for (const call of frame.callsInIf) {
        if (!frame.setters.has(call.name)) continue;
        let names = reported.get(call.stmt);
        if (names === undefined) {
          names = new Set();
          reported.set(call.stmt, names);
        }
        names.add(call.name);
      }
      for (const [stmt, names] of reported) {
        context.report({
          node: stmt,
          message: `Render-time if-statement mutates local state (${[...names].join(", ")}). Derive the value during render or handle the transition in an event handler or reducer.`,
        });
      }
    };

    return {
      FunctionDeclaration: enterFunction,
      "FunctionDeclaration:exit": exitFunction,
      FunctionExpression: enterFunction,
      "FunctionExpression:exit": exitFunction,
      ArrowFunctionExpression: enterFunction,
      "ArrowFunctionExpression:exit": exitFunction,
      VariableDeclarator(node) {
        const frame = frames[frames.length - 1];
        if (frame === undefined || !isUseStateCall(node.init)) return;
        const setter = setterNameOf(node.id);
        if (setter !== null) frame.setters.add(setter);
      },
      IfStatement(node) {
        frames[frames.length - 1]?.ifStack.push(node);
      },
      "IfStatement:exit"() {
        frames[frames.length - 1]?.ifStack.pop();
      },
      CallExpression(node) {
        const frame = frames[frames.length - 1];
        const topIf = frame?.ifStack[0];
        if (frame === undefined || topIf === undefined) return;
        const name = calleeNameOf(node.callee);
        if (name !== null) frame.callsInIf.push({ stmt: topIf, name });
      },
    };
  },
};

export default rule;
