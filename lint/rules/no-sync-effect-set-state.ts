import type { Context, Node, Operand } from "../rule.ts";

type EffectNode = Node & {
  argument?: Operand | null;
  body?: Operand;
};

type EffectRule = {
  create: (context: Context) => Record<string, (node: EffectNode) => void>;
};

type EffectOwner = {
  effectNode: Node;
  effectName: string;
  ownerFrame: FunctionFrame;
};

type EffectSetterCall = {
  effectNode: Node;
  effectName: string;
  name: string;
};

type FunctionFrame = {
  setters: Set<string>;
  effectOwner: EffectOwner | undefined;
  effectSetterCalls: EffectSetterCall[];
};

const IN_TEST_OR_STORY = /(\.test|\.stories|\.testing)\.[cm]?[jt]sx?$/;
const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect"]);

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

function isFunctionExpr(node: Operand | null | undefined): node is Operand {
  return (
    node !== null &&
    node !== undefined &&
    (node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression")
  );
}

// Synchronous local setState calls inside useEffect/useLayoutEffect bodies or their returned
// cleanup functions synchronize sibling state a frame late and create effect ping-pong. Derive the
// state during render or update it from an explicit event or subscription callback instead.
const rule: EffectRule = {
  create: (context): Record<string, (node: EffectNode) => void> => {
    if (IN_TEST_OR_STORY.test(context.filename ?? "")) return {};
    const frames: FunctionFrame[] = [];
    const effectCallbacks = new WeakMap<object, EffectOwner>();

    const enterFunction = (node: EffectNode) => {
      const effectOwner = effectCallbacks.get(node);
      if (effectOwner !== undefined && isFunctionExpr(node.body)) {
        effectCallbacks.set(node.body, effectOwner);
      }
      frames.push({
        setters: new Set(),
        effectOwner,
        effectSetterCalls: [],
      });
    };

    const exitFunction = () => {
      const frame = frames.pop();
      if (frame === undefined || frame.setters.size === 0) return;
      const reported = new Map<
        Node,
        { effectName: string; names: Set<string> }
      >();
      for (const call of frame.effectSetterCalls) {
        if (!frame.setters.has(call.name)) continue;
        let entry = reported.get(call.effectNode);
        if (entry === undefined) {
          entry = { effectName: call.effectName, names: new Set() };
          reported.set(call.effectNode, entry);
        }
        entry.names.add(call.name);
      }
      for (const [effectNode, entry] of reported) {
        context.report({
          node: effectNode,
          message: `${entry.effectName} synchronously calls local state setter (${[...entry.names].join(", ")}). Derive the state during render or update it from an explicit event.`,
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
      ReturnStatement(node) {
        const frame = frames[frames.length - 1];
        if (frame?.effectOwner === undefined) return;
        if (isFunctionExpr(node.argument)) {
          effectCallbacks.set(node.argument, frame.effectOwner);
        }
      },
      CallExpression(node) {
        const frame = frames[frames.length - 1];
        if (frame === undefined) return;
        const name = calleeNameOf(node.callee);
        if (name === null) return;
        if (EFFECT_HOOKS.has(name)) {
          const callback = node.arguments?.[0];
          if (isFunctionExpr(callback)) {
            effectCallbacks.set(callback, {
              effectNode: node,
              effectName: name,
              ownerFrame: frame,
            });
          }
        }
        if (frame.effectOwner !== undefined) {
          frame.effectOwner.ownerFrame.effectSetterCalls.push({
            effectNode: frame.effectOwner.effectNode,
            effectName: frame.effectOwner.effectName,
            name,
          });
        }
      },
    };
  },
};

export default rule;
