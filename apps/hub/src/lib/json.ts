/**
 * JSON with object keys sorted and no whitespace, so equal values give equal text: what a digest or
 * an idempotency payload hashes. Members JSON would omit are omitted; a value with `toJSON` is
 * written as what that returns.
 */
export function canonicalJson(value: unknown): string {
  if (
    typeof value === "object" &&
    value !== null &&
    "toJSON" in value &&
    typeof value.toJSON === "function"
  )
    return canonicalJson(value.toJSON());
  if (value === null || typeof value !== "object")
    return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const members = Object.entries(value)
    .filter(
      ([, member]) =>
        member !== undefined &&
        typeof member !== "function" &&
        typeof member !== "symbol",
    )
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`);
  return `{${members.join(",")}}`;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A body's JSON, or undefined when it is not JSON; any other read failure propagates. */
export async function readJson(body: {
  json(): Promise<unknown>;
}): Promise<unknown> {
  try {
    return await body.json();
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** The text's JSON, or undefined when it is not JSON. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}
