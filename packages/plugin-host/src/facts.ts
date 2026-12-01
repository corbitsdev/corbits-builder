import type { Fact } from "@corbits-builder/plugin";

// A fact that names one of a plugin's input fields, such as "filed:{kind}", or "live:{address}"
// that a check makes.
const TEMPLATE = /^(\w+):\{(\w+)\}$/;

export type ParsedFact = {
  prefix: string;
  value?: string;
  field?: string;
  not?: Fact;
};

/** Split only the first colon: a resolved value may itself contain colons, such as a URL. */
export function parseFact(fact: Fact): ParsedFact {
  const colon = fact.indexOf(":");
  const parsed: ParsedFact = { prefix: fact };
  if (colon !== -1) {
    parsed.prefix = fact.slice(0, colon);
    parsed.value = fact.slice(colon + 1);
  }
  const field = TEMPLATE.exec(fact)?.[2];
  if (field !== undefined) parsed.field = field;
  if (fact.startsWith("!")) parsed.not = fact.slice(1);
  return parsed;
}

/** The input field a templated fact names, or undefined for a plain fact. */
export const templateField = (fact: Fact) => parseFact(fact).field;

/** The state and document kind of a fact about one kind of document, or undefined for any other fact. */
export function patternFact(fact: Fact) {
  const { prefix, value } = parseFact(fact);
  if (prefix !== "filed" && prefix !== "approved") return undefined;
  if (value === undefined) return undefined;
  const kind = /^(\w+)$/.exec(value)?.[1];
  if (kind !== undefined) return { state: prefix, kind };
  return undefined;
}

/**
 * Each fact with its input field replaced by the value passed there, one fact for each listed
 * value; a template whose field the input leaves out stays unfilled.
 */
export function resolveFacts(facts: readonly Fact[], input: unknown): Fact[] {
  const fields = new Map<string, unknown>();
  if (typeof input === "object" && input !== null)
    for (const [name, value] of Object.entries(input)) fields.set(name, value);
  return facts.flatMap((fact) => {
    const { prefix, field } = parseFact(fact);
    if (field === undefined) return [fact];
    const value = fields.get(field);
    if (value === undefined) return [fact];
    let values = [value];
    if (Array.isArray(value)) values = value;
    return values.map((item) => `${prefix}:${String(item)}`);
  });
}

/** The fact a negated one, such as "!app_exists", says must not hold; undefined for any other. */
export const negated = (fact: Fact) => parseFact(fact).not;

/** Whether an action's finished work makes a fact true; "filed:{kind}" makes any document filed. */
export function makes(made: Fact, fact: Fact) {
  if (made === fact) return true;
  const parsed = parseFact(made);
  return parsed.field !== undefined && parsed.prefix === parseFact(fact).prefix;
}

// A template no input has filled holds when any document is in its state, as "filed:{kind}" does
// once something is filed: what discover can say before the coordinator picks the documents.
export function holds(fact: Fact, facts: ReadonlySet<Fact>) {
  const not = negated(fact);
  if (not !== undefined) return !facts.has(not);
  if (templateField(fact) !== undefined)
    return [...facts].some((known) => makes(fact, known));
  return facts.has(fact);
}

/**
 * The one check of what a plugin requires: for each alternative, the facts it still lacks. An
 * empty list means nothing is required or one alternative holds.
 */
export function unmet(
  requires: readonly (readonly Fact[])[],
  facts: ReadonlySet<Fact>,
): Fact[][] {
  const missing = requires.map((alternative) =>
    alternative.filter((fact) => !holds(fact, facts)),
  );
  if (missing.some((lacking) => lacking.length === 0)) return [];
  return missing;
}

/** The fact that holds once a document is approved, approved:<kind>, or design_chosen for the design. */
export function approvalFact(what: string) {
  if (what === "design") return "design_chosen";
  return `approved:${what}`;
}

/** The facts a ready-made plan step's approval asks for, one for each document it names. */
export const approvalFacts = (
  approval: { of: readonly string[] } | undefined,
) => (approval?.of ?? []).map(approvalFact);
