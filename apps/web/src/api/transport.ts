import {
  createProductApiClient,
  ProductApiError,
  type ProductApiClient,
} from "../client/index.ts";
import { serverCredentials, serverOrigin } from "./origin.ts";

/**
 * A refusal's body as JSON; undefined when it is not JSON, such as a proxy's
 * error page, or when the connection dropped while it was read, so the caller
 * still says the refusal in its own words.
 */
export async function refusalBody(cause: ProductApiError): Promise<unknown> {
  try {
    return await cause.response.clone().json();
  } catch (failure) {
    if (failure instanceof SyntaxError) return undefined;
    if (!(failure instanceof TypeError || failure instanceof DOMException))
      throw failure;
    return undefined;
  }
}

let client: ProductApiClient | undefined;

/** The typed client against the server origin, cookies included. */
export function productClient(): ProductApiClient {
  return (client ??= createProductApiClient({
    baseUrl: serverOrigin(),
    credentials: serverCredentials(),
  }));
}
