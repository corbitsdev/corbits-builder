import { type } from "arktype";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const UpstreamError = type({ error: { code: "unknown" } });

/** Extracts `payload.error.code` as a string from an upstream error body, if present. */
export function upstreamErrorCode(payload: unknown): string | undefined {
  const parsed = UpstreamError(payload);
  if (parsed instanceof type.errors) return undefined;
  return String(parsed.error.code);
}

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
