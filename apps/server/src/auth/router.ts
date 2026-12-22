import { Hono } from "hono";
import type { Store } from "../db/store.ts";

type Params = Record<string, string>;
type Handler = (
  request: Request,
  params: Params,
  url: URL,
) => Response | Promise<Response>;
type Guard = (
  request: Request,
  params: Params,
) => Response | undefined | Promise<Response | undefined>;

const notFoundResponses = new WeakSet<Response>();

export const json = (
  value: unknown,
  status = 200,
  headers?: ConstructorParameters<typeof Headers>[0],
) => {
  const merged = new Headers(headers);
  if (!merged.has("cache-control")) merged.set("cache-control", "no-store");
  return Response.json(value, { status, headers: merged });
};

/**
 * A refusal in the server's error shape, which the interface reads its code and message from, with
 * whatever else that code carries.
 */
export const refuse = (
  status: number,
  code: string,
  message: string,
  details: Readonly<Record<string, unknown>> = {},
) =>
  json(
    {
      code,
      message,
      correlationId: crypto.randomUUID(),
      retryable: status >= 500,
      ...details,
    },
    status,
  );

export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string = code,
  ) {
    super(message);
  }
}

export function requireParam(params: Params, name: string): string {
  const value = params[name];
  if (!value)
    throw new Refused(
      400,
      "missing_parameter",
      `Missing required route parameter: ${name}.`,
    );
  return value;
}

const DEFAULT_MAX_JSON_BYTES = 1_048_576;

/** Reads a request body as raw bytes with media-type validation, size ceiling, and abort cancellation. */
export async function readBinaryBody(
  request: Request,
  options: {
    mediaType: string;
    maxBytes: number;
    signal?: AbortSignal;
  },
): Promise<Uint8Array<ArrayBuffer>> {
  const contentType = request.headers.get("content-type");
  const mediaType = contentType?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== null && mediaType !== options.mediaType) {
    throw new Refused(
      415,
      "unsupported_media_type",
      `Content-Type must be ${options.mediaType}.`,
    );
  }
  const tooLargeMessage = "Request body exceeds the maximum allowed size.";
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const declaredBytes = Number(declared);
    if (Number.isFinite(declaredBytes) && declaredBytes > options.maxBytes) {
      throw new Refused(413, "payload_too_large", tooLargeMessage);
    }
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (request.body) {
    const reader = request.body.getReader();
    try {
      for (
        let next = await reader.read();
        !next.done;
        next = await reader.read()
      ) {
        if (options.signal?.aborted) {
          await reader.cancel();
          throw new DOMException("The request was aborted.", "AbortError");
        }
        total += next.value.byteLength;
        if (total > options.maxBytes) {
          await reader.cancel();
          throw new Refused(413, "payload_too_large", tooLargeMessage);
        }
        chunks.push(next.value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const combined = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

/** Reads and parses a JSON request body with a byte limit, refusing non-JSON (415), oversize (413), or malformed (400) payloads. */
export async function readJsonBody(
  request: Request,
  maxBytes = DEFAULT_MAX_JSON_BYTES,
): Promise<unknown> {
  const combined = await readBinaryBody(request, {
    mediaType: "application/json",
    maxBytes,
  });
  const text = new TextDecoder().decode(combined);
  try {
    return JSON.parse(text);
  } catch (cause) {
    if (cause instanceof SyntaxError)
      throw new Refused(
        400,
        "invalid_json",
        "Request body must be valid JSON.",
      );
    throw cause;
  }
}

export class Router {
  private readonly app = new Hono();

  constructor(readonly store?: Store) {
    this.app.notFound(() => {
      const response = new Response(null, { status: 404 });
      notFoundResponses.add(response);
      return response;
    });
    this.app.onError((cause) => {
      if (cause instanceof Refused)
        return refuse(cause.status, cause.code, cause.message);
      throw cause;
    });
  }

  use(path: string, guard: Guard): this {
    this.app.use(path, async (c, next) => {
      const blocked = await guard(c.req.raw, c.req.param());
      if (blocked) return blocked;
      await next();
      return undefined;
    });
    return this;
  }

  useWithHeaders(
    path: string,
    handler: (
      request: Request,
      params: Params,
    ) => Promise<{ response?: Response; headers?: Headers } | undefined>,
  ): this {
    this.app.use(path, async (c, next) => {
      const result = await handler(c.req.raw, c.req.param());
      if (result?.response) return result.response;
      await next();
      const cookies = result?.headers?.getSetCookie() ?? [];
      if (cookies.length > 0 && !notFoundResponses.has(c.res)) {
        try {
          for (const cookie of cookies)
            c.res.headers.append("set-cookie", cookie);
        } catch {
          const headers = new Headers(c.res.headers);
          for (const cookie of cookies) headers.append("set-cookie", cookie);
          c.res = new Response(c.res.body, {
            status: c.res.status,
            statusText: c.res.statusText,
            headers,
          });
        }
      }
      return undefined;
    });
    return this;
  }

  on(method: string, path: string, handler: Handler): this {
    this.app.on(method, path, (c) =>
      handler(c.req.raw, c.req.param(), new URL(c.req.url)),
    );
    return this;
  }

  all(path: string, handler: Handler): this {
    this.app.all(path, (c) =>
      handler(c.req.raw, c.req.param(), new URL(c.req.url)),
    );
    return this;
  }

  get = (path: string, handler: Handler) => this.on("GET", path, handler);
  post = (path: string, handler: Handler) => this.on("POST", path, handler);
  put = (path: string, handler: Handler) => this.on("PUT", path, handler);
  patch = (path: string, handler: Handler) => this.on("PATCH", path, handler);
  delete = (path: string, handler: Handler) => this.on("DELETE", path, handler);

  fetch = (request: Request) => this.app.fetch(request);

  async handle(request: Request): Promise<Response | undefined> {
    const response = await this.app.fetch(request);
    return notFoundResponses.has(response) ? undefined : response;
  }
}
