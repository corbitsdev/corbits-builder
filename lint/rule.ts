// The slice of oxlint's JS plugin API the rules here use; oxlint does not export these types.
export type Name = { type?: string; name?: string; value?: unknown };
export type TemplateElement = {
  value?: { cooked?: string | null; raw?: string };
};
export type Operand = Name & {
  type?: string;
  object?: Operand;
  property?: Name;
  expression?: Operand;
  callee?: Operand;
  arguments?: (Operand | null)[];
  elements?: (Operand | null)[];
  computed?: boolean;
  quasis?: TemplateElement[];
  expressions?: Operand[];
};
export type Node = {
  type?: string;
  key?: Name;
  id?: Operand;
  init?: Operand | null;
  callee?: Operand;
  arguments?: (Operand | null)[];
  left?: Operand;
  right?: Operand;
  operator?: string;
  discriminant?: Operand;
  cases?: { test: Operand | null }[];
  elements?: (Operand | null)[];
  source?: Operand | null;
};
export type Context = {
  filename?: string;
  cwd?: string;
  report: (report: { node: Node; message: string }) => void;
};
export type Rule = {
  create: (context: Context) => Record<string, (node: Node) => void>;
};

export const IN_TEST = /(^|\/)[^/]+\.test\.tsx?$|^test\//;

export const toPosix = (filePath: string) => filePath.replaceAll("\\", "/");

export const onImportSpecifier = (
  visit: (node: Node, specifier: string) => void,
): Record<string, (node: Node) => void> => {
  const check = (node: Node) => {
    if (
      node.source?.type === "Literal" &&
      typeof node.source.value === "string"
    )
      visit(node, node.source.value);
  };
  return {
    ImportDeclaration: check,
    ExportNamedDeclaration: check,
    ExportAllDeclaration: check,
    ImportExpression: check,
  };
};
