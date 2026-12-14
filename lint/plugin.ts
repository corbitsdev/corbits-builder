interface SourcePosition {
  line: number;
  column: number;
}

interface SourceLocation {
  start: SourcePosition;
  end: SourcePosition;
}

interface CommentNode {
  type: string;
  value: string;
  range: [number, number];
  loc: SourceLocation;
}

interface TokenNode {
  type: string;
  value: string;
  range: [number, number];
}

interface StatementNode {
  range: [number, number];
}

interface ProgramNode {
  body: readonly StatementNode[];
}

interface ExpressionNode {
  type: string;
  name?: string;
  value?: unknown;
  computed?: boolean;
  object?: ExpressionNode;
  property?: ExpressionNode;
}

interface CallExpressionNode {
  type: "CallExpression";
  callee: ExpressionNode;
  loc: SourceLocation;
}

interface SourceCode {
  text: string;
  getAllComments(): readonly CommentNode[];
  getFirstToken(node: ProgramNode): TokenNode | null;
}

interface RuleContext {
  sourceCode: SourceCode;
  report(descriptor: { loc: SourceLocation; message: string }): void;
}

function isShebang(comment: CommentNode, text: string): boolean {
  if (comment.type === "Shebang") {
    return true;
  }
  return text.startsWith("#!", comment.range[0]);
}

function isMockModuleCallee(callee: ExpressionNode): boolean {
  if (callee.type !== "MemberExpression") {
    return false;
  }
  const { object, property, computed } = callee;
  if (!object || object.type !== "Identifier" || object.name !== "mock") {
    return false;
  }
  if (!property) {
    return false;
  }
  if (!computed) {
    return property.type === "Identifier" && property.name === "module";
  }
  return property.type === "Literal" && property.value === "module";
}

export default {
  meta: {
    name: "builder",
  },
  rules: {
    "no-top-comment": {
      meta: {
        type: "layout",
        docs: {
          description: "Disallow leading comments at the top of files.",
        },
      },
      create(context: RuleContext) {
        return {
          Program(node: ProgramNode) {
            const comments = context.sourceCode.getAllComments();
            if (comments.length === 0) {
              return;
            }
            const firstToken = context.sourceCode.getFirstToken(node);
            const firstBody = node.body[0];
            const firstCodePos =
              firstToken && firstToken.type !== "Shebang"
                ? firstToken.range[0]
                : (firstBody?.range[0] ?? Number.POSITIVE_INFINITY);

            for (const comment of comments) {
              if (comment.range[0] >= firstCodePos) {
                break;
              }
              if (isShebang(comment, context.sourceCode.text)) {
                continue;
              }
              context.report({
                loc: comment.loc,
                message: "Leading top-of-file comments are disallowed.",
              });
            }
          },
        };
      },
    },
    "no-bare-mock-module": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow bare mock.module() calls in tests because Bun leaks module mocks across test files in the same process.",
        },
      },
      create(context: RuleContext) {
        return {
          CallExpression(node: CallExpressionNode) {
            if (!isMockModuleCallee(node.callee)) {
              return;
            }
            context.report({
              loc: node.loc,
              message:
                "Avoid bare mock.module() in tests; Bun leaks module mocks across test files in the same process. Use spyOn or dependency injection instead.",
            });
          },
        };
      },
    },
  },
};
