export const PG_UNIQUE_VIOLATION = "23505";

/**
 * The SQLSTATE of a failed query. Drizzle wraps the driver's error in its own and keeps the
 * driver's as `cause`, so both are read.
 */
export function pgErrorCode(error: unknown): string | undefined {
  for (let current = error; current instanceof Error; current = current.cause) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}
