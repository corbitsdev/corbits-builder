import { toPosix, type Context, type Node, type Operand } from "../rule.ts";

type JsxAttr = {
  type?: string;
  name?: { type?: string; name?: string };
  value?: {
    type?: string;
    value?: unknown;
    expression?: Operand;
  } | null;
};

type JsxOperand = Operand & {
  left?: JsxOperand;
  right?: JsxOperand;
  expression?: JsxOperand;
  openingElement?: JsxNode;
};

type JsxNode = Node & {
  name?: string | { type?: string; name?: string };
  attributes?: readonly JsxAttr[];
  openingElement?: JsxNode;
  expression?: JsxOperand;
  declaration?: JsxNode;
};

type JsxRule = {
  create: (context: Context) => Record<string, (node: JsxNode) => void>;
};

type PendingButton = {
  node: JsxNode;
  variant: string | null;
  buttonType: string | null;
  hasApproveHandler: boolean;
  inSlot: boolean;
  enclosingFn: string | null;
  assignedVar: string | null;
};

type FlaggedButton = {
  node: JsxNode;
  enclosingFn: string | null;
  assignedVar: string | null;
};

const IN_TEST_OR_STORY = /(\.test|\.stories|\.testing)\.[cm]?[jt]sx?$/;
const TARGET_SURFACE =
  /(^|\/)(?:plugins\/[^/]+\/src\/.+\.tsx|apps\/web\/src\/pages\/workspace\/prompt\/box-cards\.tsx)$/;
const SLOT_RENDERERS = new Set(["renderPrimaryAction", "renderActions"]);
const NON_PRIMARY_VARIANTS = new Set([
  "outline",
  "ghost",
  "secondary",
  "destructive",
  "link",
]);
const APPROVE_OR_SUBMIT_HANDLER =
  /^(?:on)?(?:Approve|Submit|Confirm)(?:[A-Z]|$)|^(?:approve|submit|confirm)(?:[A-Z]|$)/;
const UPPERCASE_COMPONENT = /^[A-Z]/;
const MESSAGE =
  "Route primary, approve, and submit buttons through <ScreenActions>, renderPrimaryAction, or renderActions instead of rendering a custom Button in composer or plugin surfaces.";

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

function referencesSlotRenderer(expr: JsxOperand | null | undefined): boolean {
  if (expr === null || expr === undefined) return false;
  if (expr.type === "ChainExpression") {
    return referencesSlotRenderer(expr.expression);
  }
  if (expr.type === "LogicalExpression") {
    return (
      referencesSlotRenderer(expr.left) || referencesSlotRenderer(expr.right)
    );
  }
  const name = calleeNameOf(expr);
  return name !== null && SLOT_RENDERERS.has(name);
}

function jsxNameOf(opening: JsxNode | undefined): string | null {
  const tagName = opening?.name;
  if (
    tagName !== undefined &&
    typeof tagName !== "string" &&
    tagName.type === "JSXIdentifier"
  ) {
    return tagName.name ?? null;
  }
  return null;
}

function staticStringAttr(
  attributes: readonly JsxAttr[] | undefined,
  attrName: string,
): string | null {
  for (const attr of attributes ?? []) {
    if (attr.type !== "JSXAttribute" || attr.name?.name !== attrName) continue;
    const val = attr.value;
    if (val?.type === "Literal" && typeof val.value === "string") {
      return val.value;
    }
    if (
      val?.type === "JSXExpressionContainer" &&
      val.expression?.type === "Literal" &&
      typeof val.expression.value === "string"
    ) {
      return val.expression.value;
    }
  }
  return null;
}

function isSuspiciousButton(button: PendingButton): boolean {
  if (button.inSlot) return false;
  if (button.variant === "primary") return true;
  if (button.variant !== null && NON_PRIMARY_VARIANTS.has(button.variant)) {
    return false;
  }
  return button.buttonType === "submit" || button.hasApproveHandler;
}

// Primary approval and submit actions belong in the composer slot via <ScreenActions>,
// renderPrimaryAction, or renderActions so surfaces never draw competing approve buttons.
const rule: JsxRule = {
  create: (context): Record<string, (node: JsxNode) => void> => {
    const file = toPosix(context.filename ?? "");
    if (IN_TEST_OR_STORY.test(file) || !TARGET_SURFACE.test(file)) return {};

    let slotDepth = 0;
    let onClickDepth = 0;
    let jsxExprDepth = 0;
    let functionDepth = 0;
    let currentTopFn: string | null = null;
    const exportedFns = new Set<string>();
    const slotAliases = new Set<string>();
    const varToComponent = new Map<string, string>();
    const buttonVarNodes = new WeakMap<object, string>();
    const varInitJsxNodes = new WeakSet<object>();
    const varIdNodes = new WeakSet<object>();
    const varsUsedInSlot = new Set<string>();
    const usedInSlot = new Set<string>();
    const usedOutsideSlot = new Set<string>();
    const buttonStack: PendingButton[] = [];
    const flaggedButtons: FlaggedButton[] = [];

    const isSlotRendererCall = (node: JsxNode): boolean => {
      const name = calleeNameOf(node.callee);
      return (
        name !== null && (SLOT_RENDERERS.has(name) || slotAliases.has(name))
      );
    };

    const enterFunction = (node: JsxNode) => {
      if (functionDepth === 0 && node.id?.type === "Identifier") {
        currentTopFn = node.id.name ?? null;
      }
      functionDepth += 1;
    };

    const exitFunction = () => {
      functionDepth -= 1;
      if (functionDepth === 0) currentTopFn = null;
    };

    return {
      ExportNamedDeclaration(node) {
        if (
          node.declaration?.type === "FunctionDeclaration" &&
          node.declaration.id?.name !== undefined
        ) {
          exportedFns.add(node.declaration.id.name);
        }
      },
      ExportDefaultDeclaration(node) {
        if (
          node.declaration?.type === "FunctionDeclaration" &&
          node.declaration.id?.name !== undefined
        ) {
          exportedFns.add(node.declaration.id.name);
        }
      },
      FunctionDeclaration: enterFunction,
      "FunctionDeclaration:exit": exitFunction,
      FunctionExpression: enterFunction,
      "FunctionExpression:exit": exitFunction,
      ArrowFunctionExpression: enterFunction,
      "ArrowFunctionExpression:exit": exitFunction,
      VariableDeclarator(node) {
        if (node.id !== undefined) varIdNodes.add(node.id);
        if (node.id?.type !== "Identifier" || node.id.name === undefined) {
          return;
        }
        const init: JsxOperand | null | undefined = node.init;
        if (referencesSlotRenderer(init)) {
          slotAliases.add(node.id.name);
          return;
        }
        if (init?.type !== "JSXElement") return;
        const opening = init.openingElement;
        const comp = jsxNameOf(opening);
        if (comp === null || opening === undefined) return;
        if (comp === "Button") {
          buttonVarNodes.set(opening, node.id.name);
          return;
        }
        if (UPPERCASE_COMPONENT.test(comp)) {
          varToComponent.set(node.id.name, comp);
          varInitJsxNodes.add(opening);
        }
      },
      CallExpression(node) {
        if (isSlotRendererCall(node)) slotDepth += 1;
      },
      "CallExpression:exit"(node) {
        if (isSlotRendererCall(node)) slotDepth -= 1;
      },
      JSXElement(node) {
        if (jsxNameOf(node.openingElement) === "ScreenActions") slotDepth += 1;
      },
      "JSXElement:exit"(node) {
        if (jsxNameOf(node.openingElement) === "ScreenActions") slotDepth -= 1;
      },
      JSXExpressionContainer() {
        jsxExprDepth += 1;
      },
      "JSXExpressionContainer:exit"() {
        jsxExprDepth -= 1;
      },
      JSXOpeningElement(node) {
        const name = jsxNameOf(node);
        if (name === null) return;
        if (name === "Button") {
          buttonStack.push({
            node,
            variant: staticStringAttr(node.attributes, "variant"),
            buttonType: staticStringAttr(node.attributes, "type"),
            hasApproveHandler: false,
            inSlot: slotDepth > 0,
            enclosingFn: currentTopFn,
            assignedVar: buttonVarNodes.get(node) ?? null,
          });
          return;
        }
        if (name === "ScreenActions" || !UPPERCASE_COMPONENT.test(name)) return;
        if (slotDepth > 0) usedInSlot.add(name);
        else if (!varInitJsxNodes.has(node)) usedOutsideSlot.add(name);
      },
      "JSXOpeningElement:exit"(node) {
        const top = buttonStack[buttonStack.length - 1];
        if (top === undefined || top.node !== node) return;
        buttonStack.pop();
        if (isSuspiciousButton(top)) {
          flaggedButtons.push({
            node: top.node,
            enclosingFn: top.enclosingFn,
            assignedVar: top.assignedVar,
          });
        }
      },
      JSXAttribute(node) {
        if (buttonStack.length > 0 && jsxNameOf(node) === "onClick") {
          onClickDepth += 1;
        }
      },
      "JSXAttribute:exit"(node) {
        if (buttonStack.length > 0 && jsxNameOf(node) === "onClick") {
          onClickDepth -= 1;
        }
      },
      Identifier(node) {
        const name = typeof node.name === "string" ? node.name : undefined;
        if (name === undefined) return;
        if (onClickDepth > 0 && APPROVE_OR_SUBMIT_HANDLER.test(name)) {
          const top = buttonStack[buttonStack.length - 1];
          if (top !== undefined) top.hasApproveHandler = true;
        }
        if (varIdNodes.has(node)) return;
        if (slotDepth > 0) varsUsedInSlot.add(name);
        const comp = varToComponent.get(name);
        if (comp === undefined) return;
        if (slotDepth > 0) usedInSlot.add(comp);
        else if (jsxExprDepth > 0) usedOutsideSlot.add(comp);
      },
      "Program:exit"() {
        for (const item of flaggedButtons) {
          if (
            item.assignedVar !== null &&
            varsUsedInSlot.has(item.assignedVar)
          ) {
            continue;
          }
          const isSlotOnlyHelper =
            item.enclosingFn !== null &&
            !exportedFns.has(item.enclosingFn) &&
            usedInSlot.has(item.enclosingFn) &&
            !usedOutsideSlot.has(item.enclosingFn);
          if (isSlotOnlyHelper) continue;
          context.report({ node: item.node, message: MESSAGE });
        }
      },
    };
  },
};

export default rule;
