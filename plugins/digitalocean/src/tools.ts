// undefined lets an optional field be spread in, as a code's message or server may be missing.
type Field = string | number | boolean | undefined;

/**
 * What the provisioning sequence answers the agent: ok, or one of the plugin's fixed codes, each
 * with a few typed fields. It never passes on words from the place it works with.
 */
export type Outcome<Code extends string = string> =
  | ({ ok: true } & Record<string, Field>)
  | ({ ok: false; code: Code } & Record<string, Field>);

/** A failed outcome with its code and any typed fields. */
export const failed = <Code extends string>(
  code: Code,
  fields: Record<string, Field> = {},
): Outcome<Code> => ({ ok: false, code, ...fields });
