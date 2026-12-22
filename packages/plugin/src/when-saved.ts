import { type } from "arktype";

/** Whether the project has saved a project value, by its name. */
export type IsSaved = (name: string) => boolean;

export const savedIn =
  (values: Readonly<Record<string, unknown>>): IsSaved =>
  (name) =>
    values[name] !== null && values[name] !== undefined;

// Words a text adds once the project has saved a value, by the value's name. A project that never
// saved it reads the text without them, so a feature only some projects use changes nothing a model
// reads in the others.
export const WhenSaved = type({ "[string]": "string > 0" });
export type WhenSaved = typeof WhenSaved.infer;

/** The added words a project with these values reads, in the order they are declared. */
export const whenSavedText = (
  words: WhenSaved | undefined,
  isSaved: IsSaved,
): string[] =>
  Object.entries(words ?? {})
    .filter(([name]) => isSaved(name))
    .map(([, text]) => text);
