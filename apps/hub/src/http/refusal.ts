import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { RequestError } from "./errors.ts";

// The routes the web reads at tenant level answer a refusal as `{ error: { code, message } }`; the
// project routes answer as `{ code, ...details }`. Each route says which by the renderer it calls.

/** The tenant-level refusal: `{ error: { code, message, ...details } }`. */
export function tenantRefusal(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
  details: Record<string, unknown> = {},
): Response {
  return c.json({ error: { code, message, ...details } }, status);
}

export function renderTenantError(c: Context, error: unknown): Response {
  if (!(error instanceof RequestError)) throw error;
  return tenantRefusal(c, error.status, error.code, error.code, error.details);
}

export function renderProjectError(c: Context, error: unknown): Response {
  if (!(error instanceof RequestError)) throw error;
  return c.json({ code: error.code, ...error.details }, error.status);
}
