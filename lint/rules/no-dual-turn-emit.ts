import type { Context, Node, Operand } from "../rule.ts";

type BranchTag = {
  ifNode: object;
  branch: "consequent" | "alternate";
};

type SettleCall = {
  method: string;
  branches: readonly BranchTag[];
};

type TellCall = {
  node: FlowNode;
  branches: readonly BranchTag[];
  guardedBySettled: boolean;
};

type FlowNode = Node & {
  name?: string;
  value?: unknown;
  test?: FlowNode;
  consequent?: FlowNode;
  alternate?: FlowNode | null;
  argument?: FlowNode | null;
  body?: FlowNode | readonly FlowNode[];
};

type FlowRule = {
  create: (context: Context) => Record<string, (node: FlowNode) => void>;
};

type FunctionFrame = {
  varDeclStack: string[];
  settleVars: Set<string>;
  branchStack: BranchTag[];
  guardedDepth: number;
  exitedBlockStack: boolean[];
  settleCalls: SettleCall[];
  tellCalls: TellCall[];
};

const IN_TEST_OR_STORY = /(\.test|\.stories|\.testing)\.[cm]?[jt]sx?$/;
const SETTLE_METHOD = /^settle(?:[A-Z]|$)/;

function unwrapChain(operand: Operand | undefined): Operand | undefined {
  return operand?.type === "ChainExpression"
    ? unwrapChain(operand.expression)
    : operand;
}

function memberMethodOf(callee: Operand | undefined): string | null {
  const target = unwrapChain(callee);
  if (target?.type !== "MemberExpression" || target.computed === true) {
    return null;
  }
  return target.property?.name ?? null;
}

function isSettleOrAnswer(method: string): boolean {
  return method === "answer" || SETTLE_METHOD.test(method);
}

function settledGuardKind(
  test: FlowNode | undefined,
  settleVars: ReadonlySet<string>,
): "truthy" | "falsy" | "none" {
  if (test === undefined || settleVars.size === 0) return "none";
  if (
    test.type === "Identifier" &&
    test.name !== undefined &&
    settleVars.has(test.name)
  ) {
    return "truthy";
  }
  if (
    test.type === "UnaryExpression" &&
    test.operator === "!" &&
    test.argument?.type === "Identifier" &&
    test.argument.name !== undefined &&
    settleVars.has(test.argument.name)
  ) {
    return "falsy";
  }
  if (
    test.type === "BinaryExpression" &&
    (test.operator === "===" || test.operator === "!==")
  ) {
    const leftVar =
      test.left?.type === "Identifier" &&
      test.left.name !== undefined &&
      settleVars.has(test.left.name);
    const rightVar =
      test.right?.type === "Identifier" &&
      test.right.name !== undefined &&
      settleVars.has(test.right.name);
    const lit = leftVar ? test.right : rightVar ? test.left : undefined;
    if (lit?.type === "Literal" && typeof lit.value === "boolean") {
      const checksTrue =
        test.operator === "===" ? lit.value === true : lit.value === false;
      return checksTrue ? "truthy" : "falsy";
    }
  }
  return "none";
}

function alwaysExits(stmt: FlowNode | null | undefined): boolean {
  if (stmt === null || stmt === undefined) return false;
  if (stmt.type === "ReturnStatement" || stmt.type === "ThrowStatement") {
    return true;
  }
  if (stmt.type === "BlockStatement" && Array.isArray(stmt.body)) {
    return alwaysExits(stmt.body[stmt.body.length - 1]);
  }
  return false;
}

function areMutuallyExclusive(
  a: readonly BranchTag[],
  b: readonly BranchTag[],
): boolean {
  for (const tagA of a) {
    for (const tagB of b) {
      if (tagA.ifNode === tagB.ifNode && tagA.branch !== tagB.branch) {
        return true;
      }
    }
  }
  return false;
}

// Invoking both a settle/answer call and tell() along the same execution path emits two turns for
// one user action. Mutually exclusive branches (such as `if (settled) ... else session.tell(...)`
// or an early-returning `if (settled) return ...`) emit only one turn and are allowed.
const rule: FlowRule = {
  create: (context): Record<string, (node: FlowNode) => void> => {
    if (IN_TEST_OR_STORY.test(context.filename ?? "")) return {};
    const frames: FunctionFrame[] = [];
    const branchEnter = new WeakMap<object, BranchTag>();
    const guardedEnter = new WeakSet<object>();
    const exitsAfterIf = new WeakSet<object>();

    const enterFunction = () => {
      frames.push({
        varDeclStack: [],
        settleVars: new Set(),
        branchStack: [],
        guardedDepth: 0,
        exitedBlockStack: [false],
        settleCalls: [],
        tellCalls: [],
      });
    };

    const exitFunction = () => {
      const frame = frames.pop();
      if (
        frame === undefined ||
        frame.settleCalls.length === 0 ||
        frame.tellCalls.length === 0
      ) {
        return;
      }
      for (const tell of frame.tellCalls) {
        if (tell.guardedBySettled) continue;
        const conflicting = frame.settleCalls.filter(
          (settle) => !areMutuallyExclusive(settle.branches, tell.branches),
        );
        if (conflicting.length === 0) continue;
        const methods = [
          ...new Set(conflicting.map((item) => item.method)),
        ].join(", ");
        context.report({
          node: tell.node,
          message: `Handler invokes both ${methods}() and tell() on the same path. Combine into one atomic session transition or guard them in mutually exclusive branches.`,
        });
        return;
      }
    };

    return {
      FunctionDeclaration: enterFunction,
      "FunctionDeclaration:exit": exitFunction,
      FunctionExpression: enterFunction,
      "FunctionExpression:exit": exitFunction,
      ArrowFunctionExpression: enterFunction,
      "ArrowFunctionExpression:exit": exitFunction,
      BlockStatement() {
        frames[frames.length - 1]?.exitedBlockStack.push(false);
      },
      "BlockStatement:exit"() {
        frames[frames.length - 1]?.exitedBlockStack.pop();
      },
      VariableDeclarator(node) {
        const frame = frames[frames.length - 1];
        if (frame === undefined) return;
        if (node.id?.type === "Identifier" && node.id.name !== undefined) {
          frame.varDeclStack.push(node.id.name);
        }
      },
      "VariableDeclarator:exit"(node) {
        const frame = frames[frames.length - 1];
        if (frame === undefined) return;
        if (node.id?.type === "Identifier" && node.id.name !== undefined) {
          frame.varDeclStack.pop();
        }
      },
      IfStatement(node) {
        const frame = frames[frames.length - 1];
        if (frame === undefined) return;
        if (node.consequent !== undefined) {
          branchEnter.set(node.consequent, {
            ifNode: node,
            branch: "consequent",
          });
        }
        if (node.alternate !== null && node.alternate !== undefined) {
          branchEnter.set(node.alternate, {
            ifNode: node,
            branch: "alternate",
          });
        }
        const guard = settledGuardKind(node.test, frame.settleVars);
        if (guard === "truthy") {
          if (node.alternate !== null && node.alternate !== undefined) {
            guardedEnter.add(node.alternate);
          }
          if (alwaysExits(node.consequent)) exitsAfterIf.add(node);
        } else if (guard === "falsy") {
          if (node.consequent !== undefined) guardedEnter.add(node.consequent);
          if (alwaysExits(node.alternate)) exitsAfterIf.add(node);
        }
      },
      "IfStatement:exit"(node) {
        const frame = frames[frames.length - 1];
        if (frame === undefined || !exitsAfterIf.has(node)) return;
        const top = frame.exitedBlockStack.length - 1;
        if (top >= 0) frame.exitedBlockStack[top] = true;
      },
      "*"(node) {
        const frame = frames[frames.length - 1];
        if (frame === undefined) return;
        const tag = branchEnter.get(node);
        if (tag !== undefined) frame.branchStack.push(tag);
        if (guardedEnter.has(node)) frame.guardedDepth += 1;
      },
      "*:exit"(node) {
        const frame = frames[frames.length - 1];
        if (frame === undefined) return;
        if (branchEnter.has(node)) frame.branchStack.pop();
        if (guardedEnter.has(node)) frame.guardedDepth -= 1;
      },
      CallExpression(node) {
        const frame = frames[frames.length - 1];
        if (frame === undefined) return;
        const method = memberMethodOf(node.callee);
        if (method === null) return;
        if (method === "tell") {
          frame.tellCalls.push({
            node,
            branches: [...frame.branchStack],
            guardedBySettled:
              frame.guardedDepth > 0 || frame.exitedBlockStack.some(Boolean),
          });
          return;
        }
        if (isSettleOrAnswer(method)) {
          frame.settleCalls.push({
            method,
            branches: [...frame.branchStack],
          });
          for (const varName of frame.varDeclStack) {
            frame.settleVars.add(varName);
          }
        }
      },
    };
  },
};

export default rule;
