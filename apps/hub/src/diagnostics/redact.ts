import { isRecord, parseJson } from "../lib/json.ts";

export const REDACTED = "[redacted]";

// Matched against a property name with its case and punctuation removed, so apiKey, api_key and
// X-Api-Key are one name.
const SECRET_NAME =
  /authorization|cookie|password|passwd|passphrase|secret|token|apikey|privatekey|accesskey|signingkey|credential|bearer/;

const MAX_JSON_DEPTH = 3;

// Start at the secret word so long names without one are scanned only once. Escaped quotes
// belong to the credential, so only an unescaped quote can end a quoted value. A quote that is
// never closed was cut off, so the value runs to the end of the text.
const SECRET_ASSIGNMENT =
  /((?:password|passwd|passphrase|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|signing[_-]?key|credential)[A-Za-z0-9_.-]*)(["']?\s*[:=]\s*)((?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')[^\s,{}[\];]*|"(?:\\.|[^"\\])*\\?$|'(?:\\.|[^'\\])*\\?$|[^\s]+)/gi;

const TEXT_SECRETS: readonly (readonly [RegExp, string])[] = [
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  // A header as a line of text: everything after its name goes, to the end of the line.
  [
    /\b((?:proxy-)?authorization|(?:set-)?cookie|x-api-key|x-auth-token)(["']?\s*[:=]\s*)[^\r\n]*/gi,
    `$1$2${REDACTED}`,
  ],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  // Whatever a URL holds before its host: a user and password, a token alone or a password alone.
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/?#@]+@/gi, `$1${REDACTED}@`],
  // The shapes providers give their keys, and a signed web token.
  [
    /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bglpat-[A-Za-z0-9_-]{16,}|\bnpm_[A-Za-z0-9]{20,}|\bxox[abeprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g,
    REDACTED,
  ],
];

const plainName = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]/g, "");

// Only numeric token counts are exempt; strings under the same names may carry credentials.
function namesSecret(name: string, value: unknown): boolean {
  const plain = plainName(name);
  if (!SECRET_NAME.test(plain)) return false;
  return !(
    (plain.endsWith("tokens") || plain.endsWith("tokencount")) &&
    typeof value === "number"
  );
}

// A boolean is left out: it has too few values to find by matching.
function leaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "number") return [String(value)];
  if (Array.isArray(value)) return value.flatMap(leaves);
  if (isRecord(value)) return Object.values(value).flatMap(leaves);
  return [];
}

const MIN_LITERAL_REDACT_LENGTH = 4;

// Each private value as text can carry it: as it is, escaped inside JSON, and encoded in a URL.
function literalForms(values: readonly unknown[]): Set<string> {
  const forms = new Set<string>();
  for (const literal of values.flatMap(leaves)) {
    if (literal.length < MIN_LITERAL_REDACT_LENGTH) continue;
    forms.add(literal);
    forms.add(JSON.stringify(literal).slice(1, -1));
    forms.add(encodeURIComponent(literal));
  }
  return forms;
}

// One pattern replaces every form in a single pass, the longest first, so a short value never
// splits a longer one or the marker that replaced it.
function literalPattern(forms: ReadonlySet<string>): RegExp | undefined {
  if (forms.size === 0) return undefined;
  const escaped = [...forms]
    .sort((left, right) => right.length - left.length)
    .map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(escaped.join("|"), "g");
}

function embeddedJson(text: string): unknown {
  if (!/^\s*[[{"]/.test(text)) return undefined;
  const parsed = parseJson(text);
  if (typeof parsed === "string" || isRecord(parsed) || Array.isArray(parsed))
    return parsed;
  return undefined;
}

/**
 * Returns the one pass every exported value goes through. It removes the value of each property
 * with a secret's name, each Authorization or Cookie header, each key or token it can tell by
 * shape, and the project's private values, by name and wherever their text appears. JSON held in a
 * string is read and redacted as JSON, so a secret inside a tool's arguments is found by its name.
 */
export function createRedactor(
  privateValues: Readonly<Record<string, unknown>> = {},
): (value: unknown) => unknown {
  const privateNames = new Set(Object.keys(privateValues));
  const forms = literalForms(Object.values(privateValues));
  const literal = literalPattern(forms);

  const redactText = (text: string, jsonDepth: number): string => {
    // An entire string matching a private literal (including serialized JSON) is redacted whole.
    if (forms.has(text)) return REDACTED;
    const parsed = embeddedJson(text);
    if (parsed !== undefined) {
      // Withhold deeper encoded content rather than exporting credentials we cannot inspect.
      if (jsonDepth >= MAX_JSON_DEPTH) return REDACTED;
      return JSON.stringify(redact(parsed, jsonDepth + 1));
    }
    let clean = text;
    for (const [pattern, replacement] of TEXT_SECRETS)
      clean = clean.replace(pattern, replacement);
    clean = clean.replace(
      SECRET_ASSIGNMENT,
      (match, name: string, separator: string, held: string) => {
        // Text logs can leave punctuation and closing JSON delimiters on a numeric count.
        if (!namesSecret(name, parseJson(held.replace(/[,;\]}]+$/, ""))))
          return match;
        return `${name}${separator}${REDACTED}`;
      },
    );
    // Replace private literals last so short values never break JSON parsing or credential patterns.
    if (literal !== undefined) clean = clean.replace(literal, REDACTED);
    return clean;
  };

  const redact = (value: unknown, jsonDepth = 0): unknown => {
    if (typeof value === "string") return redactText(value, jsonDepth);
    if (typeof value === "number") {
      if (forms.has(String(value))) return REDACTED;
      return value;
    }
    if (Array.isArray(value)) {
      if (
        value.length === 2 &&
        typeof value[0] === "string" &&
        (privateNames.has(value[0]) || namesSecret(value[0], value[1]))
      )
        return [redactText(value[0], jsonDepth), REDACTED];
      return value.map((held) => redact(held, jsonDepth));
    }
    if (!isRecord(value)) return value;
    // A header as an object, the shape HAR gives it: its name is in one property and what it
    // holds in another.
    const namedSecret =
      typeof value.name === "string" &&
      (privateNames.has(value.name) || namesSecret(value.name, value.value));
    return Object.fromEntries(
      Object.entries(value).map(([name, held]) => {
        if (
          (namedSecret && name === "value") ||
          privateNames.has(name) ||
          namesSecret(name, held)
        )
          return [redactText(name, jsonDepth), REDACTED];
        return [redactText(name, jsonDepth), redact(held, jsonDepth)];
      }),
    );
  };
  return redact;
}
