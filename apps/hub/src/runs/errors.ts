import { GateClosed, RunNotFound } from "@corbits-builder/run-control";
import { RequestError } from "../http/errors.ts";

/** RunControl's refusals as route refusals; anything else as it was thrown. */
export function refusalOf(error: unknown, notFound: string): unknown {
  if (error instanceof RunNotFound) return new RequestError(404, notFound);
  if (error instanceof GateClosed) return new RequestError(409, "gate_closed");
  return error;
}
