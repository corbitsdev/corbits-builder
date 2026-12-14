import { type, type Type } from "arktype";

const jsonParse = type("string.json.parse");

export function readJson<S extends Type>(
  text: string,
  schema: S,
): S["infer"] | null {
  const parsed = jsonParse(text);
  if (parsed instanceof type.errors) return null;
  const read = schema(parsed);
  return read instanceof type.errors ? null : read;
}
