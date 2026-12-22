import { type } from "arktype";

export type DescribedField = {
  about: string;
  choices?: Readonly<Record<string, string>>;
  otherwise?: string;
  // The project value this field is about: guidance leaves the field out until a project has saved it.
  onlyWhenSaved?: string;
};

/**
 * A field of a coordinator tool as its published schema describes it and a refusal repeats it, with
 * the fields of what it holds when it holds objects. Choices known only from the project's catalog
 * are added to the refusal alone.
 */
export type Described = DescribedField & {
  fields?: Readonly<Record<string, Described>>;
};

function formatFieldDescription({
  about,
  choices = {},
  otherwise,
}: DescribedField): string {
  const parts = [
    about,
    ...Object.entries(choices).map(([name, text]) => `${name}: ${text}`),
  ];
  if (otherwise !== undefined) parts.push(otherwise);
  return parts.join(" ");
}

const PlainRecord = type("Record<string, unknown>");

// Sets each property's description from its field, at every depth the schema nests objects.
function applyFieldDescriptions(
  node: unknown,
  fields: Readonly<Record<string, Described>>,
): void {
  if (Array.isArray(node)) {
    for (const each of node) applyFieldDescriptions(each, fields);
    return;
  }
  if (!PlainRecord.allows(node)) return;
  applyFieldDescriptions(node["items"], fields);
  applyFieldDescriptions(node["anyOf"], fields);
  const { properties } = node;
  if (!PlainRecord.allows(properties)) return;
  for (const [name, property] of Object.entries(properties)) {
    const field = fields[name];
    if (!PlainRecord.allows(property) || field === undefined) continue;
    property["description"] = formatFieldDescription(field);
    if (field.fields) applyFieldDescriptions(property, field.fields);
  }
}

type JsonSchemaOptions = Parameters<typeof PlainRecord.toJsonSchema>[0];

export function describedSchema(
  schema: { toJsonSchema(options?: JsonSchemaOptions): object },
  fields: Readonly<Record<string, Described>>,
): Record<string, unknown> {
  // A copy at every depth, since describing sets each property's description in place.
  const json = {
    ...structuredClone(
      schema.toJsonSchema({ fallback: { predicate: (ctx) => ctx.base } }),
    ),
  };
  applyFieldDescriptions(json, fields);
  return json;
}
