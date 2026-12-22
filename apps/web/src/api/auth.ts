import { type } from "arktype";
import { productName, wording } from "../config.ts";
import {
  apiRequest,
  serverCredentials,
  serverOrigin,
  subscribeUnauthorized,
} from "./transport.ts";
import { ApiFailure, type Workspace } from "./types.ts";
import {
  readStoredPreference,
  writeStoredPreference,
} from "../lib/stored-preference.ts";

export type ServerUser = {
  id: string;
  name: string;
  email: string;
};

export type ServerSession = { user: ServerUser } | null;

export type MePrincipal = Readonly<{
  principalId: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  kind: string;
  status: string;
  roles: Readonly<{ id: string; name: string }>[];
}>;

export type MePrincipalsPage = Readonly<{
  data: MePrincipal[];
  nextCursor: string | null;
}>;

// better-auth answers with `message` or `error.message` on a refusal, and `user` on a session.
const AuthMessage = type("string.json.parse").to({ message: "string > 0" });
const AuthErrorMessage = type("string.json.parse").to({
  error: { message: "string > 0" },
});
const AuthSession = type("string.json.parse").to({
  user: { id: "string", email: "string", "name?": "string | null" },
});
const AuthNull = type("string.json.parse").to("null");

async function serverAuth(
  path: string,
  init: RequestInit,
): Promise<{ response: Response; text: string }> {
  try {
    const response = await fetch(`${serverOrigin()}/api/auth${path}`, {
      ...init,
      credentials: serverCredentials(),
    });
    const text = await response.text();
    return { response, text };
  } catch (cause) {
    throw new ApiFailure(
      {
        code: "host_unreachable",
        message: wording.auth.unreachable,
        correlationId: "-",
        retryable: true,
      },
      undefined,
      { cause },
    );
  }
}

function messageOf(text: string, fallback: string): string {
  const body = AuthMessage(text);
  if (!(body instanceof type.errors)) return body.message;
  const nested = AuthErrorMessage(text);
  return nested instanceof type.errors ? fallback : nested.error.message;
}

function userOf(text: string): ServerUser | null {
  const session = AuthSession(text);
  if (session instanceof type.errors) return null;
  const { id, email, name } = session.user;
  return {
    id,
    name: typeof name === "string" && name.trim().length > 0 ? name : email,
    email,
  };
}

function takeLocalBootToken(): string | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const token = url.searchParams.get("local_token");
  if (token === null) return null;
  url.searchParams.delete("local_token");
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(window.history.state, "", next);
  return token;
}

let pendingSession: Promise<ServerSession> | null = null;

async function fetchServerSession(): Promise<ServerSession> {
  const localToken = takeLocalBootToken();
  const search = new URLSearchParams();
  if (localToken !== null) search.set("local_token", localToken);
  const qs = search.toString();
  const path = `/get-session${qs ? `?${qs}` : ""}`;
  const { response, text } = await serverAuth(path, { method: "GET" });
  if (response.status === 401 || response.status === 403) {
    clearWorkspaceTenant();
    return null;
  }
  if (!response.ok) {
    throw new ApiFailure(
      {
        code: "session_unreadable",
        message: messageOf(text, wording.auth.accountUnreadable),
        correlationId: "-",
        retryable: response.status >= 500,
      },
      response.status,
    );
  }
  // better-auth answers a request with no session with a JSON null.
  if (!(AuthNull(text) instanceof type.errors)) {
    clearWorkspaceTenant();
    return null;
  }
  const user = userOf(text);
  if (user === null)
    throw new ApiFailure(
      {
        code: "session_unreadable",
        message: wording.auth.accountUnreadable,
        correlationId: "-",
        retryable: false,
      },
      response.status,
    );
  return { user };
}

export function getServerSession(): Promise<ServerSession> {
  if (pendingSession !== null) return pendingSession;
  const run = (async () => {
    try {
      return await fetchServerSession();
    } finally {
      pendingSession = null;
    }
  })();
  pendingSession = run;
  return run;
}

async function emailAuth(
  path: "/sign-in/email" | "/sign-up/email",
  body: Record<string, string>,
  copy: { failed: string; noUser: string },
): Promise<ServerUser> {
  const { response, text } = await serverAuth(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(messageOf(text, copy.failed));
  }
  const user = userOf(text);
  if (!user) throw new Error(copy.noUser);
  cachedTenantId = undefined;
  return user;
}

export function signInServer(input: {
  email: string;
  password: string;
}): Promise<ServerUser> {
  return emailAuth("/sign-in/email", input, wording.auth.signIn);
}

export function signUpServer({
  name,
  ...input
}: {
  name?: string;
  email: string;
  password: string;
}): Promise<ServerUser> {
  const trimmedName = name?.trim();
  const fallbackName = input.email.split("@")[0] ?? input.email;
  return emailAuth(
    "/sign-up/email",
    {
      ...input,
      name:
        trimmedName !== undefined && trimmedName.length > 0
          ? trimmedName
          : fallbackName,
    },
    wording.auth.signUp,
  );
}

export async function signOutServer(): Promise<void> {
  const { response, text } = await serverAuth("/sign-out", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  if (!response.ok && response.status !== 401) {
    throw new Error(messageOf(text, wording.auth.signOutFailed));
  }
  cachedTenantId = undefined;
}

class NoWorkspaceError extends Error {}

/** A workspace: one root tenant the person belongs to, with its own projects and credentials. */
export type { Workspace };

/** Which workspace this browser last chose; the server's memberships decide whether it still holds. */
const WORKSPACE_KEY = "builder-workspace";

let cachedTenantId: string | undefined;

/** Clears the cached workspace tenant id (e.g. on sign-out or HTTP 401). */
export function clearWorkspaceTenant(): void {
  cachedTenantId = undefined;
}

subscribeUnauthorized(clearWorkspaceTenant);

export function mePrincipals(
  query?: { cursor?: string; limit?: number },
  signal?: AbortSignal,
): Promise<MePrincipalsPage> {
  const search = new URLSearchParams();
  if (query?.cursor) search.set("cursor", query.cursor);
  if (query?.limit !== undefined) search.set("limit", String(query.limit));
  const qs = search.toString();
  return apiRequest(`/api/me/principals${qs ? `?${qs}` : ""}`, signal);
}

/** Whether the person may change the open workspace: the server lets owners and admins, not members. */
export async function mayChangeWorkspace(
  signal?: AbortSignal,
): Promise<boolean> {
  const [tenantId, principals] = await Promise.all([
    workspaceTenantId(),
    mePrincipals(undefined, signal),
  ]);
  return (
    principals.data
      .find((principal) => principal.tenantId === tenantId)
      ?.roles.some(({ name }) => name !== "member") ?? false
  );
}

/** The person's workspaces under the install root, oldest first, read from their memberships. */
export async function listWorkspaces(
  signal?: AbortSignal,
): Promise<Workspace[]> {
  return (await apiRequest<{ data: Workspace[] }>("/api/workspaces", signal))
    .data;
}

/**
 * The open workspace's tenant id, cached for the session: the one this browser chose while the
 * person still belongs to it, else their first. Every other module in this directory scopes its
 * calls with it.
 */
export async function workspaceTenantId(): Promise<string> {
  if (cachedTenantId) return cachedTenantId;
  const workspaces = await listWorkspaces();
  const chosen = readStoredPreference(WORKSPACE_KEY);
  const open =
    workspaces.find((workspace) => workspace.id === chosen) ?? workspaces[0];
  if (!open) throw new NoWorkspaceError(wording.auth.noWorkspace);
  return (cachedTenantId = open.id);
}

/** Makes `tenantId` the open workspace; every later read scopes itself with it. */
export function openWorkspace(tenantId: string): void {
  writeStoredPreference(WORKSPACE_KEY, tenantId);
  cachedTenantId = tenantId;
}

/** A new workspace under the install root; the server picks its slug and makes the person its owner. */
export async function createWorkspace(name: string): Promise<Workspace> {
  const created = await apiRequest<{ id: string }>(
    "/api/workspaces",
    undefined,
    { name },
  );
  return { id: created.id, name };
}

/**
 * Makes sure the signed-in person holds a workspace tenant: on a fresh server
 * the first sign-in creates it, later sessions only resolve it. Without this
 * every fold read fails with "not a member of any workspace" and the shell
 * reads as if the server were down.
 */
export async function ensureWorkspace(): Promise<string> {
  try {
    return await workspaceTenantId();
  } catch (error) {
    if (!(error instanceof NoWorkspaceError)) throw error;
    openWorkspace((await createWorkspace(productName)).id);
    return workspaceTenantId();
  }
}

const ServerMethods = type("string.json.parse").to({
  "collaborators?": "boolean",
  "singleUser?": "boolean",
  "appFolder?": "boolean",
});

export type ServerFeatures = {
  collaborators: boolean;
  singleUser: boolean;
  /** Whether a new project can work in a folder on the server's machine. */
  appFolder: boolean;
};

/** What the server offers. A failed read throws, so the query keeps the last answer it had. */
export async function getServerFeatures(): Promise<ServerFeatures> {
  const { response, text } = await serverAuth("/methods", { method: "GET" });
  if (!response.ok)
    throw new Error(`server features: HTTP ${String(response.status)}`);
  const parsed = ServerMethods.assert(text);
  return {
    collaborators: parsed.collaborators === true,
    singleUser: parsed.singleUser === true,
    appFolder: parsed.appFolder === true,
  };
}
