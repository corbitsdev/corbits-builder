import { type } from "arktype";
import {
  FileValue,
  LinkValue,
  type ValueDeclaration,
  type ValueType,
} from "@corbits-builder/plugin";
import {
  ProjectError,
  typeIssues,
  type ProjectErrorIssue,
} from "../projects/errors.ts";
import { declarations } from "../artifacts/design-tokens.ts";

const STORED_TYPES = {
  text: type("string"),
  json: type("unknown"),
  link: LinkValue,
  file: FileValue,
};

// These characters would let a saved value break out of its CSS declaration or rule.
const TOKEN_TEXT = type(/^[^;{}<>\\]+$/);

export type ProjectState = {
  styles: string | undefined;
  stored: Readonly<Record<string, unknown>>;
  materials: readonly { artifactId: string; name: string }[];
};

type Styled = ValueDeclaration & {
  style: NonNullable<ValueDeclaration["style"]>;
};

const isStyled = (declaration: ValueDeclaration): declaration is Styled =>
  declaration.style !== undefined;

function tokenValues(tokens: ReadonlyMap<string, string>, { style }: Styled) {
  const token = tokens.get(style.token);
  if (token === undefined) return [];
  if (!style.leads) return [token];
  return token
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function schemaForType(valueType: ValueType, declaration: ValueDeclaration) {
  if (valueType === "text" && declaration.pattern !== undefined)
    return type(new RegExp(declaration.pattern));
  return STORED_TYPES[valueType];
}

const declaredSchema = (declaration: ValueDeclaration) =>
  [declaration.type]
    .flat()
    .map((valueType) => schemaForType(valueType, declaration))
    .reduce((one, other) => one.or(other));

function readStyled(tokens: ReadonlyMap<string, string>, declaration: Styled) {
  let [value] = tokenValues(tokens, declaration);
  if (value === undefined) return null;
  // writeStyled quotes the leading value, so it reads back without its quotes.
  if (declaration.style.leads) value = value.replace(/^"|"$/g, "");
  if (!declaredSchema(declaration).allows(value)) return null;
  return value;
}

function writeStyled(value: string, styles: string, declaration: Styled) {
  if (!declaration.style.leads) return value;
  return [
    JSON.stringify(value),
    ...tokenValues(declarations(styles, ":root"), declaration).slice(1),
  ].join(", ");
}

const invalid = (key: string, issues: readonly ProjectErrorIssue[]) =>
  new ProjectError(400, "invalid_project_value", { key, issues });

function typeOfShape(value: unknown): ValueType {
  if (typeof value === "string") return "text";
  if (typeof value !== "object" || value === null) return "json";
  if ("link" in value) return "link";
  if ("file" in value) return "file";
  return "json";
}

function storedValue(
  name: string,
  value: unknown,
  declaration: ValueDeclaration,
  state: ProjectState,
) {
  const types = [declaration.type].flat();
  const shape = typeOfShape(value);
  let schema = declaredSchema(declaration);
  // Check against the type the value's shape names, so the error fits that type.
  if (types.includes(shape)) schema = schemaForType(shape, declaration);
  const checked = schema(value);
  if (checked instanceof type.errors)
    throw invalid(name, typeIssues(checked, name));
  if (!types.includes("file") || !FileValue.allows(checked)) return checked;
  const material = state.materials.find(
    ({ artifactId }) => artifactId === checked.file,
  );
  if (material === undefined)
    throw invalid(name, [
      {
        path: `${name}.file`,
        message: "is not a file attached to this project",
      },
    ]);
  return { file: material.artifactId, name: material.name };
}

export function projectValueWrites(
  values: Readonly<Record<string, unknown>>,
  state: ProjectState,
  declared: ReadonlyMap<string, ValueDeclaration>,
) {
  const tokens: Record<string, string> = {};
  const stored: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(values)) {
    const declaration = declared.get(name);
    if (!declaration)
      throw new Error(`${name} is not a declared project value`);
    // A filed design must always have its tokens, so null cannot clear a styled value.
    if (value === null) {
      if (state.styles !== undefined && isStyled(declaration))
        throw invalid(name, [
          {
            path: name,
            message: "is held by the filed design and cannot be cleared",
          },
        ]);
      stored[name] = null;
      continue;
    }
    const checked = storedValue(name, value, declaration, state);
    if (
      state.styles === undefined ||
      !isStyled(declaration) ||
      typeof checked !== "string"
    ) {
      stored[name] = checked;
      continue;
    }
    const written = TOKEN_TEXT(writeStyled(checked, state.styles, declaration));
    if (written instanceof type.errors)
      throw invalid(name, typeIssues(written, name));
    tokens[declaration.style.token] = written;
  }
  return { tokens, stored };
}

export function readProjectValues(
  names: readonly string[],
  state: ProjectState,
  declared: ReadonlyMap<string, ValueDeclaration>,
  manages = true,
): Record<string, unknown> {
  let tokens: ReadonlyMap<string, string> | undefined;
  return Object.fromEntries(
    names.map((name) => {
      const declaration = declared.get(name);
      // A private value works like a password, so only someone who may manage the project reads it.
      if (declaration?.private && !manages) return [name, null];
      if (
        state.styles === undefined ||
        declaration === undefined ||
        !isStyled(declaration)
      )
        return [name, state.stored[name] ?? null];
      tokens ??= declarations(state.styles, ":root");
      return [name, readStyled(tokens, declaration)];
    }),
  );
}
