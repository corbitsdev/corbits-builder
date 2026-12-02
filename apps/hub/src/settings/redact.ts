import { isRecord, parseJson } from "../lib/json.ts";

export const REDACTED = "[redacted]";

// A field whose name ends in one of these holds a secret whatever its value looks like. Matching
// the end keeps counts such as `inputTokens` and ids such as `credentialId`.
const SECRET_NAME_ENDINGS = [
  "authorization",
  "cookie",
  "password",
  "passphrase",
  "secret",
  "token",
  "credential",
  "credentials",
  "apikey",
  "accesskey",
  "privatekey",
  "secretkey",
];

// Secrets that turn up inside free text such as tool output, whatever field holds it.
const SECRET_TEXT = [
  /\bbearer\s+[\w.~+/-]+=*/gi,
  /\bsk-[\w-]{16,}/g,
  /\bgh[pousr]_\w{20,}/g,
  /\bxox[abprs]-[\w-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /(?<=[?&](?:token|key|secret|password|signature|sig|code)=)[^&#\s"']+/gi,
  /(?<=\/\/)[^/\s:@]+:[^/\s@]+(?=@)/g,
  /(?<=\b\w*(?:TOKEN|SECRET|PASSWORD|API_KEY)=)\S+/g,
];

// A private text shorter than this is an ordinary word; blanking it everywhere would hide the
// bundle without keeping a secret.
const SHORTEST_PRIVATE_TEXT = 6;

function isSecretName(name: string): boolean {
  const plain = name.toLowerCase().replace(/[^a-z]/g, "");
  return SECRET_NAME_ENDINGS.some((ending) => plain.endsWith(ending));
}

function textsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsOf);
  if (isRecord(value)) return Object.values(value).flatMap(textsOf);
  return [];
}

/**
 * Copies a JSON value with each secret replaced by REDACTED: a field named for a secret, each text
 * in the project's private values, and the known shapes of keys and tokens in any text.
 */
export function createRedactor(privateValues: readonly unknown[]) {
  const privateTexts = privateValues
    .flatMap(textsOf)
    .filter((text) => text.length >= SHORTEST_PRIVATE_TEXT)
    // Longest first, so a private text inside a longer one leaves none of the longer one behind.
    .toSorted((left, right) => right.length - left.length);

  function redactText(text: string): string {
    // JSON in a text, such as a tool call's arguments, has field names of its own to check.
    const parsed = parseJson(text);
    if (typeof parsed === "object" && parsed !== null)
      return JSON.stringify(redact(parsed));
    let redacted = text;
    for (const privateText of privateTexts)
      redacted = redacted.replaceAll(privateText, REDACTED);
    for (const pattern of SECRET_TEXT)
      redacted = redacted.replace(pattern, REDACTED);
    return redacted;
  }

  function redact(value: unknown): unknown {
    if (typeof value === "string") return redactText(value);
    if (Array.isArray(value)) return value.map(redact);
    if (!isRecord(value)) return value;
    const copy: Record<string, unknown> = {};
    for (const [name, field] of Object.entries(value)) {
      if (isSecretName(name)) {
        copy[name] = REDACTED;
        continue;
      }
      copy[name] = redact(field);
    }
    return copy;
  }

  return redact;
}
