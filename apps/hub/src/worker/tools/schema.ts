// A tool input that checks with one arktype type and is offered to the model with a JSON Schema
// written for it, so field descriptions reach the model while the check stays the type's.
import type { Type } from "arktype";
import {
  describedSchema,
  type Described,
} from "@corbits-builder/schemas/described-schema";

/** `base` with `schema` as the JSON Schema it is offered with. */
export function offeredAs<In>(
  base: Type<In>,
  schema: Record<string, unknown>,
): Type<In> {
  return new Proxy(base, {
    get(target, key, receiver) {
      if (key === "toJsonSchema") return () => structuredClone(schema);
      return Reflect.get(target, key, receiver);
    },
  });
}

/** `base` offered with each field's description, at every depth. */
export const described = <In>(
  base: Type<In>,
  fields: Readonly<Record<string, Described>>,
): Type<In> =>
  offeredAs(
    base,
    describedSchema({ toJsonSchema: () => jsonSchema(base) }, fields),
  );

/** `schema`'s JSON Schema, a part JSON Schema cannot say (a narrowing, a morph) offered as its base. */
export function jsonSchema(
  schema: Pick<Type<unknown>, "toJsonSchema">,
): Record<string, unknown> {
  return schema.toJsonSchema({ fallback: (ctx) => ctx.base }) as Record<
    string,
    unknown
  >;
}
