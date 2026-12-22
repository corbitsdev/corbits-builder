import { type, type ArkErrors, type Type } from "arktype";
import type { DescribedField as Field } from "@corbits-builder/schemas/described-schema";
import {
  isRecord,
  type Director,
  type Intent,
  type ProjectValues,
  type Surface,
  type WrongField,
} from "./definitions.ts";
import { whenSavedText, type IsSaved } from "./when-saved.ts";

/** The value an arktype type checked, or undefined when the check failed. */
export const parsed = <T>(checked: T | ArkErrors) => {
  if (checked instanceof type.errors) return undefined;
  return checked;
};

// Every wrong field at once, so an agent fixing one is never refused again for the next.
type Refusal = { wrong: readonly WrongField[] };

export type Refused = { ok: false; refusal: Refusal; text: string };

// What did not happen, as the refusal's first words: "was not shown" for a screen.
const SHOWN = "was not shown";
const STARTED = "was not started";

const refused = (
  handle: string,
  outcome: string,
  refusal: Refusal,
  input: unknown,
): Refused => ({
  ok: false,
  refusal,
  text: refusalText(handle, outcome, refusal, input),
});

/** Each field a schema's errors name, with the first problem each has. */
export function wrongFields(errors: ArkErrors) {
  const wrong = new Map<string, string>();
  for (const error of errors) {
    const [head = "input", ...inside] = error.path;
    const field = String(head);
    if (wrong.has(field)) continue;
    if (inside.length > 0)
      wrong.set(field, `${inside.join(".")} ${error.problem}`);
    else wrong.set(field, error.problem);
  }
  return [...wrong].map(([field, problem]) => ({ field, problem }));
}

function schemaRefusal(
  fields: Record<string, Field | undefined>,
  errors: ArkErrors,
): Refusal {
  return {
    wrong: wrongFields(errors).map(({ field, problem }) => {
      const wrong: WrongField = { field, problem };
      const described = fields[field];
      if (described?.choices) wrong.choices = described.choices;
      else if (described) wrong.about = described.about;
      if (described?.otherwise) wrong.otherwise = described.otherwise;
      return wrong;
    }),
  };
}

// Only fields with no error of their own count as fine, so the agent is never told a wrong one was.
function fineFields(raw: unknown, errors: ArkErrors) {
  if (!isRecord(raw)) return {};
  const failing = new Set(errors.map((error) => String(error.path[0])));
  return Object.fromEntries(
    Object.entries(raw).filter(([name]) => !failing.has(name)),
  );
}

export function validateInput<In, Out, Prepared, Resources>(
  handle: string,
  screen: Surface<In, Out, Prepared, Resources>,
  rawInput: unknown,
  project: ProjectValues,
):
  | { ok: true; input: Type<In>["infer"]; prepared: Prepared | undefined }
  | Refused {
  const input = screen.input(rawInput);
  if (input instanceof type.errors)
    return refused(
      handle,
      SHOWN,
      schemaRefusal(screen.describe.fields, input),
      fineFields(rawInput, input),
    );
  const wrong = screen.validate?.(input, project) ?? [];
  if (wrong.length > 0) return refused(handle, SHOWN, { wrong }, input);
  return { ok: true, input, prepared: screen.prepare?.(input, project) };
}

export function validateOutput<In, Out, Prepared, Resources>(
  handle: string,
  screen: Surface<In, Out, Prepared, Resources>,
  rawOutput: unknown,
): { ok: true; output: Type<Out>["infer"] } | Refused {
  const output = screen.output(rawOutput);
  if (output instanceof type.errors)
    return refused(
      handle,
      SHOWN,
      schemaRefusal({}, output),
      fineFields(rawOutput, output),
    );
  return { ok: true, output };
}

export function validateActionInput<In>(
  handle: string,
  workflow: Pick<Director<In> | Intent<In>, "input" | "describe">,
  rawInput: unknown,
): { ok: true; input: Type<In>["infer"] } | Refused {
  const input = workflow.input(rawInput);
  if (input instanceof type.errors)
    return refused(
      handle,
      STARTED,
      schemaRefusal(workflow.describe.fields, input),
      fineFields(rawInput, input),
    );
  return { ok: true, input };
}

function columns(rows: Record<string, string>, indent: string) {
  const width = Math.max(...Object.keys(rows).map((name) => name.length)) + 2;
  return Object.entries(rows).map(
    ([name, about]) => `${indent}${name.padEnd(width)}${about}`,
  );
}

export function guidanceText<In, Out, Prepared, Resources>(
  handle: string,
  screen: Surface<In, Out, Prepared, Resources>,
  reads: readonly string[],
  isSaved: IsSaved,
) {
  const { summary, when, unless, whenSaved, fields } = screen.describe;
  const lines = [
    `${handle}: ${summary}`,
    `Use it when: ${when}`,
    `Not when: ${unless}`,
    ...whenSavedText(whenSaved, isSaved),
  ];
  if (reads.length > 0)
    lines.push(
      `Builder gives the screen the project's ${reads.join(", ")} itself; do not pass them.`,
    );
  lines.push("", inputText(fields, isSaved));
  return lines.join("\n");
}

// The input a plugin takes, field by field, as its guidance shows it.
export function inputText(fields: Record<string, Field>, isSaved: IsSaved) {
  const lines = ["Input:"];
  const entries = Object.entries(fields).filter(
    ([, { onlyWhenSaved }]) =>
      onlyWhenSaved === undefined || isSaved(onlyWhenSaved),
  );
  const width = Math.max(...entries.map(([name]) => name.length)) + 2;
  for (const [name, field] of entries) {
    lines.push(`  ${name.padEnd(width)}${field.about}`);
    if (field.choices) lines.push(...columns(field.choices, "    "));
    if (field.otherwise) lines.push(`    ${field.otherwise}`);
  }
  return lines.join("\n");
}

const wrongNames = ({ wrong }: Refusal) => [
  ...new Set(wrong.map(({ field }) => field)),
];

/** How many fields are wrong, as a sentence: "One field is wrong." */
function wrongCount(refusal: Refusal) {
  const { length } = wrongNames(refusal);
  if (length === 1) return "One field is wrong.";
  return `${length} fields are wrong.`;
}

/** Each wrong field with its problem and what it takes, a line or more each. */
function wrongText({ wrong }: Refusal) {
  return wrong.flatMap(({ field, problem, about, choices, otherwise }) => {
    const lines = [`${field}: ${problem}`];
    if (choices) lines.push("  Use one of:", ...columns(choices, "    "));
    if (about) lines.push(`  It takes: ${about}`);
    if (otherwise) lines.push(`  ${otherwise}`);
    return lines;
  });
}

function refusalText(
  handle: string,
  outcome: string,
  refusal: Refusal,
  input: unknown,
) {
  const lines = [
    `${handle} ${outcome}. ${wrongCount(refusal)}`,
    "",
    ...wrongText(refusal),
    "",
  ];
  const names = wrongNames(refusal);
  let given: Record<string, unknown> = {};
  if (isRecord(input)) given = input;
  const fine = Object.entries(given)
    .filter(([name]) => !names.includes(name))
    .map(([name, value]) => `${name} ${JSON.stringify(value)}`);
  if (fine.length > 0)
    lines.push(`Your other fields were fine: ${fine.join(", ")}.`);
  lines.push(
    `Call again with the same input and ${names.join(" and ")} corrected.`,
  );
  return lines.join("\n");
}
