import { type } from "arktype";
import { env } from "../db/environment.ts";
import { rolesIn, type Store, type Workspace } from "../db/store.ts";
import type { ServerAuth } from "./better-auth.ts";
import {
  clearLocalSessionCookie,
  consumeLocalBootToken,
  createLocalSessionCookie,
  hasValidLocalSession,
  isSingleUserMode,
  shouldRenewLocalSession,
  SINGLE_USER,
} from "./local-session.ts";
import { acceptsAppFolder } from "../projects/app-folder.ts";
import { json, readJsonBody, refuse, Refused, type Router } from "./router.ts";
import type { AuthUser } from "./workspace.ts";

const WorkspaceBody = type({
  "name?": "string",
});

// Resolved once per request in Hono middleware so downstream handlers read the
// signed-in person synchronously without redundant database queries.
const requestUsers = new WeakMap<Request, AuthUser | undefined>();

const workspacesOf = (store: Store, userId: string) =>
  store.state.workspaces.filter(
    (workspace) => rolesIn(store.state, workspace.id, userId).length > 0,
  );

function workspaceOf(
  store: Store,
  request: Request,
  tenantId: string,
): Workspace | undefined {
  const person = personOf(store, request);
  if (!person || rolesIn(store.state, tenantId, person.id).length === 0)
    return undefined;
  return store.state.workspaces.find((workspace) => workspace.id === tenantId);
}

const LOOPBACK_HOST_PATTERN =
  /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const SAFE_HTTP_METHODS: ReadonlySet<string> = new Set([
  "GET",
  "HEAD",
  "OPTIONS",
]);

export function isLoopbackHost(request: Request): boolean {
  const host = request.headers.get("host") ?? new URL(request.url).host;
  return LOOPBACK_HOST_PATTERN.test(host.trim());
}

function requireTrustedOrigin(trustedOrigins: readonly string[]) {
  const allowed = new Set(trustedOrigins);
  return (request: Request) => {
    if (SAFE_HTTP_METHODS.has(request.method.toUpperCase())) return undefined;
    const fetchSite = request.headers
      .get("sec-fetch-site")
      ?.trim()
      .toLowerCase();
    if (fetchSite === "cross-site") {
      return refuse(
        403,
        "csrf_rejected",
        "Cross-site state-changing requests are not allowed.",
      );
    }
    const origin = request.headers.get("origin")?.trim();
    if (origin !== undefined && origin !== "") {
      if (allowed.has(origin)) return undefined;
      const requestUrl = new URL(request.url);
      const requestHost = (request.headers.get("host") ?? requestUrl.host)
        .trim()
        .toLowerCase();
      try {
        const originUrl = new URL(origin);
        if (
          originUrl.protocol === requestUrl.protocol &&
          originUrl.host.toLowerCase() === requestHost
        ) {
          return undefined;
        }
      } catch {
        // Malformed Origin header is rejected below.
      }
      return refuse(403, "csrf_rejected", "Request origin is not trusted.");
    }
    return undefined;
  };
}

function decodePathname(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

function attachSession(auth: ServerAuth | undefined) {
  return async (request: Request) => {
    const pathname = decodePathname(new URL(request.url).pathname);
    if (pathname.startsWith("/api/auth/")) return undefined;
    if (isSingleUserMode()) {
      if (isLoopbackHost(request) && hasValidLocalSession(request)) {
        requestUsers.set(request, SINGLE_USER);
        if (shouldRenewLocalSession(request)) {
          const headers = new Headers();
          headers.append("set-cookie", createLocalSessionCookie(request));
          return { headers };
        }
      }
      return undefined;
    }
    if (!auth) return undefined;
    const { response: session, headers } = await auth.api.getSession({
      headers: request.headers,
      returnHeaders: true,
    });
    if (session?.user) {
      requestUsers.set(request, {
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
      });
    }
    return headers.getSetCookie().length > 0 ? { headers } : undefined;
  };
}

// Enforce workspace membership inside Hono so percent-encoded paths (for example /api/%74enants/...)
// are decoded by the router before matching and can never bypass tenant authorization.
function requireWorkspaceMember(store: Store) {
  return (request: Request, params: Record<string, string>) => {
    if (!personOf(store, request)) {
      return refuse(401, "unauthenticated", "Sign in first.");
    }
    const tenantId = params["tenantId"];
    if (!tenantId || !workspaceOf(store, request, tenantId)) {
      return refuse(
        403,
        "forbidden",
        "You are not a member of this workspace.",
      );
    }
    return undefined;
  };
}

/** The signed-in person behind a request, or undefined. */
export function personOf(
  _store: Store,
  request: Request,
): AuthUser | undefined {
  return requestUsers.get(request);
}

/** Whether the signed-in person holds a role that may mutate workspace resources. */
export function mayChange(
  store: Store | undefined,
  request: Request,
  tenantId: string,
): boolean {
  if (!store) return false;
  const person = personOf(store, request);
  return (
    !!person &&
    rolesIn(store.state, tenantId, person.id).some((role) => role !== "member")
  );
}

/** Throws 403 Refused unless the signed-in person holds a role that may mutate workspace resources. */
export function requireWorkspaceChange(
  store: Store | undefined,
  request: Request,
  tenantId: string,
  message: string,
): void {
  if (!mayChange(store, request, tenantId)) {
    throw new Refused(403, "forbidden", message);
  }
}

function mountWorkspaces(router: Router, store: Store) {
  router.get("/api/workspaces", (request) => {
    const person = personOf(store, request);
    if (!person) return refuse(401, "unauthenticated", "Sign in first.");
    const data = workspacesOf(store, person.id).map(({ id, name }) => ({
      id,
      name,
    }));
    return json({ data });
  });

  router.post("/api/workspaces", async (request) => {
    const person = personOf(store, request);
    if (!person) return refuse(401, "unauthenticated", "Sign in first.");
    const body = WorkspaceBody(await readJsonBody(request));
    if (body instanceof type.errors)
      return refuse(400, "invalid_request", body.summary);
    const trimmedName = body.name?.trim();
    const workspace: Workspace = {
      id: `ws-${crypto.randomUUID().slice(0, 8)}`,
      name:
        trimmedName !== undefined && trimmedName !== ""
          ? trimmedName
          : "Workspace",
      ownerId: person.id,
      createdAt: new Date().toISOString(),
    };
    store.state.workspaces.push(workspace);
    await store.save();
    return json({ id: workspace.id });
  });

  router.get("/api/me/principals", (request) => {
    const person = personOf(store, request);
    if (!person) return refuse(401, "unauthenticated", "Sign in first.");
    const data = workspacesOf(store, person.id).map((workspace) => ({
      principalId: person.id,
      tenantId: workspace.id,
      tenantName: workspace.name,
      tenantSlug: workspace.id,
      kind: "user",
      status: "active",
      roles: rolesIn(store.state, workspace.id, person.id).map((role) => ({
        id: role,
        name: role,
      })),
    }));
    return json({ data, nextCursor: null });
  });
}

/** Mounts better-auth endpoints, session resolution middleware, and workspace routes. */
export function mountAuth(
  router: Router,
  store: Store,
  auth?: ServerAuth,
  trustedOrigins: readonly string[] = [],
) {
  const serverAuth = isSingleUserMode() ? undefined : auth;
  if (!isSingleUserMode() && !serverAuth) {
    throw new Error(
      "ServerAuth is required when single-user mode is disabled.",
    );
  }
  router.use("/api/*", requireTrustedOrigin(trustedOrigins));
  router.useWithHeaders("/api/*", attachSession(serverAuth));
  router.use("/api/tenants/:tenantId/*", requireWorkspaceMember(store));

  router.get("/api/auth/methods", () =>
    json({
      google: false,
      emailPassword: true,
      magicLink: false,
      passwordReset: false,
      verificationEmail: false,
      collaborators: Boolean(env.BUILDER_COLLABORATORS),
      singleUser: isSingleUserMode(),
      appFolder: acceptsAppFolder(),
    }),
  );

  if (serverAuth) {
    router.all("/api/auth/*", (request) => serverAuth.handler(request));
  } else {
    router.get("/api/auth/get-session", (request) => {
      if (!isLoopbackHost(request)) {
        return refuse(
          403,
          "forbidden",
          "Single-user mode requires a loopback Host header.",
        );
      }
      if (hasValidLocalSession(request)) {
        if (shouldRenewLocalSession(request)) {
          return json({ user: SINGLE_USER }, 200, {
            "set-cookie": createLocalSessionCookie(request),
          });
        }
        return json({ user: SINGLE_USER });
      }
      const token = new URL(request.url).searchParams.get("local_token");
      if (token === null) {
        return refuse(
          403,
          "forbidden",
          "A valid local boot token is required.",
        );
      }
      if (!consumeLocalBootToken(token)) {
        return refuse(403, "forbidden", "Invalid or expired local boot token.");
      }
      return json({ user: SINGLE_USER }, 200, {
        "set-cookie": createLocalSessionCookie(request),
      });
    });

    router.post("/api/auth/sign-out", (request) => {
      if (!isLoopbackHost(request)) {
        return refuse(
          403,
          "forbidden",
          "Single-user mode requires a loopback Host header.",
        );
      }
      return json({ success: true }, 200, {
        "set-cookie": clearLocalSessionCookie(request),
      });
    });

    router.all("/api/auth/*", () =>
      refuse(
        403,
        "forbidden",
        "Single-user mode does not allow sign-up or external auth routes.",
      ),
    );
  }
  mountWorkspaces(router, store);
}
