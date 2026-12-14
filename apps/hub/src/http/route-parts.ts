import type { Context } from "hono";
import { readJson } from "../lib/json.ts";
import { RequestError } from "./errors.ts";

export const security = [{ sessionCookie: [] }, { deviceBearer: [] }];

export const body = async (c: { req: { json(): Promise<unknown> } }) => {
  const json = await readJson(c.req);
  if (json === undefined) throw new RequestError(400, "invalid_json");
  return json;
};

const JSON_CONTENT = /^application\/json(?:\s*;|$)/i;

/**
 * The 415 answer to a body that is not declared JSON, or undefined for one that is: a route whose
 * body changes state refuses a form post a browser could send across sites without a preflight.
 */
export const requireJson = (c: Context): Response | undefined =>
  JSON_CONTENT.test(c.req.header("content-type") ?? "")
    ? undefined
    : c.json({ code: "json_content_type_required" }, 415);
