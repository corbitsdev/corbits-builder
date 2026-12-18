import { diagnosticLog } from "../lib/diagnostic-log.ts";
import { parseRefusal } from "./types.ts";

export function serverOrigin(): string {
  return typeof window === "undefined" ? "" : window.location.origin;
}

/** Same-origin through the proxy; cookies ride the page's own jar. */
export function serverCredentials(): RequestCredentials {
  return "include";
}

/** `withCredentials` for `EventSource`, which has no `RequestCredentials` union. */
export function serverEventSourceCredentials(): boolean {
  return false;
}

export class ProductApiError extends Error {
  constructor(readonly response: Response) {
    super(response.statusText);
    this.name = "ProductApiError";
  }
}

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

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

/** Notifies listeners when any API request fails with HTTP 401. */
export function notifyUnauthorized(): void {
  for (const listener of unauthorizedListeners) listener();
}

/** Subscribes to HTTP 401 responses from any API request. */
export function subscribeUnauthorized(
  listener: UnauthorizedListener,
): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function tenantPath(tenantId: string): string {
  return `/api/tenants/${encodeURIComponent(tenantId)}`;
}

export function projectPath(tenantId: string, projectId: string): string {
  return `${tenantPath(tenantId)}/projects/${encodeURIComponent(projectId)}`;
}

export function serverUrl(path: string): string {
  const origin = serverOrigin();
  return origin ? new URL(path, origin).href : path;
}

/** Low-level fetch against the server origin with cookies, 401 notification, and status check. */
export async function apiFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  const method = init.method ?? "GET";
  let response: Response;
  try {
    response = await fetch(serverUrl(path), {
      ...init,
      headers,
      cache: "no-store",
      credentials: serverCredentials(),
    });
  } catch (cause) {
    // A request the caller gave up on is no failure of the server's.
    if (!(cause instanceof DOMException && cause.name === "AbortError"))
      diagnosticLog.failedRequest({ method, url: path, status: 0 });
    throw cause;
  }
  if (response.status === 401) notifyUnauthorized();
  if (!response.ok) {
    const refusal = new ProductApiError(response);
    void logRefusal(method, path, refusal);
    throw refusal;
  }
  return response;
}

// The refusal's code, read from a copy so the caller still reads the body itself.
async function logRefusal(
  method: string,
  path: string,
  refusal: ProductApiError,
) {
  const { code } = parseRefusal(await refusalBody(refusal));
  diagnosticLog.failedRequest({
    method,
    url: path,
    status: refusal.response.status,
    ...(code === undefined ? {} : { code }),
  });
}

/** JSON request against the server origin. */
export async function apiRequest<T>(
  path: string,
  signal?: AbortSignal,
  mutation?: unknown,
  method: "POST" | "PATCH" | "DELETE" = "POST",
): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });
  if (mutation !== undefined) headers.set("Content-Type", "application/json");
  const response = await apiFetch(path, {
    method: mutation === undefined ? "GET" : method,
    headers,
    ...(signal ? { signal } : {}),
    ...(mutation === undefined ? {} : { body: JSON.stringify(mutation) }),
  });
  // A delete answers with no body.
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Downloads a binary archive response and extracts its filename from Content-Disposition. */
export async function downloadArchive(
  path: string,
  fallback: string,
  signal?: AbortSignal,
  init: RequestInit = {},
): Promise<{ filename: string; archive: Blob }> {
  const response = await apiFetch(path, signal ? { ...init, signal } : init);
  const disposition = response.headers.get("content-disposition") ?? "";
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename="([^"]*)"/i.exec(disposition)?.[1];
  const filename =
    encoded === undefined ? (plain ?? fallback) : decodeURIComponent(encoded);
  return { filename, archive: await response.blob() };
}
