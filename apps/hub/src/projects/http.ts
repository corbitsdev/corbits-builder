import type { Context } from "hono";
import type { AccessEnv } from "../access/index.ts";
import { RequestError } from "../http/errors.ts";

export type ProjectEnv = AccessEnv;
export type ProjectContext = Context<ProjectEnv>;

/** Runs a route; a RequestError answers with its status, code and details, anything else is a 500. */
export async function answer(
  c: ProjectContext,
  respond: () => Promise<Response>,
): Promise<Response> {
  try {
    return await respond();
  } catch (error) {
    if (error instanceof RequestError)
      return c.json({ code: error.code, ...error.details }, error.status);
    throw error;
  }
}
