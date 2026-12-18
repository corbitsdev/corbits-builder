import { join, resolve } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "@hono/bun";
import type { ServerError } from "@corbits-builder/schemas/diagnostics";
import { mountAuth } from "./auth/auth.ts";
import {
  createServerAuth,
  resolveAuthSecret,
  trustedOriginsFor,
  type ServerAuth,
} from "./auth/better-auth.ts";
import { ensureSingleUser, isSingleUserMode } from "./auth/local-session.ts";
import { refuse, Router } from "./auth/router.ts";
import type { Core } from "./core/runtime.ts";
import { mountUserSecrets } from "./credentials/user-secrets.ts";
import { currentVault, Vault } from "./credentials/vault.ts";
import { env, readEnv } from "./db/environment.ts";
import { Store } from "./db/store.ts";
import { serverErrors } from "./diagnostics/server-errors.ts";

const WEB_DIST = resolve(import.meta.dir, "..", "..", "web", "dist");

const web = new Hono();
web.use("*", serveStatic({ root: WEB_DIST }));
web.use("*", serveStatic({ root: WEB_DIST, path: "index.html" }));

const SECURITY_HEADERS: readonly (readonly [string, string])[] = [
  ["x-content-type-options", "nosniff"],
  ["x-frame-options", "DENY"],
  ["referrer-policy", "strict-origin-when-cross-origin"],
];

function withSecurityHeaders(response: Response, isApi = false): Response {
  const apply = (headers: Headers) => {
    for (const [name, value] of SECURITY_HEADERS) {
      if (!headers.has(name)) headers.set(name, value);
    }
    if (isApi && !headers.has("cache-control"))
      headers.set("cache-control", "no-store");
  };
  try {
    apply(response.headers);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    apply(headers);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

export type ServerOptions = {
  port: number;
  dataDirectory: string;
  hostname?: string;
  store?: Store;
  core?: Core | (() => Core | undefined);
  log?: (line: string) => void;
};

export async function startServer(
  options: ServerOptions,
  mount: (router: Router, store: Store) => void,
) {
  const store = options.store ?? (await Store.open());
  const baseURL =
    readEnv("SERVER_PUBLIC_URL") ?? `http://localhost:${String(options.port)}`;
  const trustedOrigins = trustedOriginsFor(options.port, baseURL);
  let auth: ServerAuth | undefined;
  if (isSingleUserMode()) {
    await ensureSingleUser(store);
  } else {
    auth = createServerAuth(store, {
      baseURL,
      secret: await resolveAuthSecret(),
      trustedOrigins,
    });
  }
  const router = new Router(store);
  mountAuth(router, store, auth, trustedOrigins);
  const vault =
    currentVault() ??
    (await Vault.open(join(options.dataDirectory, "vault.key")));
  mountUserSecrets(router, vault, store, options.core);
  mount(router, store);
  const log =
    options.log ??
    ((line: string) => {
      process.stdout.write(`${line}\n`);
    });

  const server = Bun.serve({
    port: options.port,
    hostname: options.hostname ?? env.HOST ?? "127.0.0.1",
    idleTimeout: 0,
    async fetch(request) {
      let url: URL;
      try {
        url = new URL(request.url);
      } catch {
        return withSecurityHeaders(
          refuse(400, "bad_request", "Malformed request URL."),
          true,
        );
      }
      if (!url.pathname.startsWith("/api/"))
        return withSecurityHeaders(await web.fetch(request));
      // Every failure an API request ends in is kept for the feedback form, whichever route failed.
      const failed = (failure: Omit<ServerError, "at" | "method" | "path">) =>
        serverErrors.record({
          at: new Date().toISOString(),
          method: request.method,
          path: url.pathname,
          ...failure,
        });
      let response: Response | undefined;
      try {
        response = await router.handle(request);
      } catch (cause) {
        // error() below answers it, with only the cause and not the request.
        failed({
          message:
            cause instanceof Error
              ? (cause.stack ?? cause.message)
              : String(cause),
        });
        throw cause;
      }
      if (response && response.status >= 500) {
        // Read from a copy, so the refusal's code is kept and the body still reaches the caller.
        const body = (await response
          .clone()
          .json()
          .catch(() => null)) as { code?: unknown; message?: unknown } | null;
        failed({
          status: response.status,
          message:
            typeof body?.message === "string"
              ? body.message
              : response.statusText,
          ...(typeof body?.code === "string" ? { code: body.code } : {}),
        });
      }
      if (response) return withSecurityHeaders(response, true);
      log(
        `unserved ${request.method} ${url.pathname.replace(/\/(sb|p|ws)-[a-z0-9-]+/g, "/:id")}`,
      );
      return withSecurityHeaders(
        refuse(
          404,
          "not_found",
          `${request.method} ${url.pathname} is not served.`,
        ),
        true,
      );
    },
    error(cause) {
      log(`error ${cause.stack ?? cause.message}`);
      return withSecurityHeaders(
        refuse(500, "internal", "Internal server error."),
        true,
      );
    },
  });
  return { server, store };
}
