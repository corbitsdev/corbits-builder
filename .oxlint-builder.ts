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
  },
};
