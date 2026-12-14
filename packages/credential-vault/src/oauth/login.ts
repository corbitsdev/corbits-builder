// Browser-driven sign-in to a model provider. The browser gets an authorize URL and a login id and
// nothing else: the PKCE verifier, the loopback listener and the token exchange stay in this
// process, and the only thing that crosses back out is the id of the credential the tokens were
// stored under. A login is not durable state: it cannot outlive the process holding its verifier.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Context, Env, Hono, MiddlewareHandler } from "hono";
import { credential } from "../schema.ts";
import { CredentialNameTakenError, createVault } from "../store.ts";
import type { CredentialCipher, VaultDb } from "../types.ts";
import { startCallbackServer } from "./callback-server.ts";
import {
  buildAuthorizeUrl,
  generatePkce,
  generateState,
  type BaseTokens,
  type OAuthClientConfig,
} from "./client.ts";
import {
  accountIdOf,
  OAUTH_PROVIDER_METADATA_KEY,
  oauthMaterial,
} from "./token-store.ts";

/**
 * One provider the host offers for sign-in. The host owns the provider packages, so this library
 * sees only an OAuth config, a code exchange and a refresh.
 */
export type OAuthLoginProvider = {
  readonly oauthConfig: OAuthClientConfig;
  readonly exchange: (
    code: string,
    verifier: string,
    now: number,
  ) => Promise<BaseTokens>;
  /** Absent when the provider issues no refreshable token: its credentials wait for a new sign-in. */
  readonly refresh?: (
    refreshSecret: string,
    now: number,
  ) => Promise<BaseTokens>;
  /** Credential metadata derived from fresh tokens, such as an account id; never a token. */
  readonly metadata?: (tokens: BaseTokens) => Record<string, string>;
};
export type OAuthLoginProviders = Readonly<Record<string, OAuthLoginProvider>>;

export type MountOAuthLoginOptions<E extends Env> = {
  // The vault's database and cipher: a finished login stores its tokens as a credential the tenant
  // holds.
  readonly db: VaultDb;
  readonly cipher: CredentialCipher;
  readonly providers: OAuthLoginProviders;
  readonly requireGrant: MiddlewareHandler<E>;
  /** The tenant and person a request acts for, as the hub's access middleware resolved them. */
  caller(c: Context<E>): { tenantId: string; userId: string };
  readonly loginTtlMs?: number;
  readonly onError?: (error: unknown, context: { provider: string }) => void;
};

/** What polling a login answers. */
export type LoginState =
  | { status: "pending" }
  | { status: "completed"; credentialId: string }
  | { status: "failed"; message: string }
  | { status: "cancelled" };

// An abandoned login holds the provider's fixed loopback port, so it is not held long.
const DEFAULT_LOGIN_TTL_MS = 5 * 60 * 1000;
// How long a settled or expired login still answers its poll.
const SETTLED_RETENTION_MS = 5 * 60 * 1000;

type LoginHandle = {
  readonly authorizeUrl: string;
  /** Never rejects, so a login nobody polls never ends as an unhandled rejection. */
  readonly completed: Promise<{ tokens: BaseTokens } | { error: unknown }>;
  cancel(): void;
};

type Login = {
  readonly tenantId: string;
  readonly userId: string;
  readonly provider: string;
  readonly handle: LoginHandle;
  expiresAt: number;
  state: LoginState;
  // Ends the login once it has waited its time, so its listener does not outlive it unasked.
  expiry?: ReturnType<typeof setTimeout>;
};

async function startLogin(
  provider: OAuthLoginProvider,
  signal: AbortSignal,
): Promise<LoginHandle> {
  const pkce = generatePkce();
  const state = generateState();
  const server = await startCallbackServer(
    state,
    provider.oauthConfig.redirectUri,
  );
  const completed = (async () => {
    try {
      const code = await server.waitForCode(signal);
      return {
        tokens: await provider.exchange(code, pkce.verifier, Date.now()),
      };
    } catch (error) {
      return { error };
    } finally {
      server.close();
    }
  })();
  return {
    authorizeUrl: buildAuthorizeUrl(provider.oauthConfig, pkce, state),
    completed,
    cancel: () => server.close(),
  };
}

const failure = (code: string, message: string) => ({
  error: { code, message },
});

function startBody(
  body: unknown,
): { provider: string; credentialName: string } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { provider, credentialName } = body as Record<string, unknown>;
  if (
    typeof provider !== "string" ||
    provider.length === 0 ||
    typeof credentialName !== "string" ||
    credentialName.trim().length === 0
  )
    return undefined;
  return { provider, credentialName };
}

/**
 * Mounts `/oauth-logins` and `/oauth-logins/*` on a tenant-scoped router. close cancels every
 * pending login, freeing the loopback ports their listeners hold.
 */
export function mountOAuthLogin<E extends Env>(
  app: Hono<E>,
  options: MountOAuthLoginOptions<E>,
): { close(): void } {
  const vault = createVault({ db: options.db, cipher: options.cipher });
  const ttlMs = options.loginTtlMs ?? DEFAULT_LOGIN_TTL_MS;
  const logins = new Map<string, Login>();
  // One live login per provider: its listener holds the one port the provider redirects to, so a
  // second attempt has nowhere to listen. The person who started it resumes it instead, which also
  // keeps the authorize page already open in their browser valid.
  const live = new Map<string, string>();

  const settle = (id: string, state: LoginState) => {
    const login = logins.get(id);
    if (login === undefined) return;
    if (live.get(login.provider) === id) live.delete(login.provider);
    if (login.state.status !== "pending") return;
    clearTimeout(login.expiry);
    login.state = state;
    login.expiresAt = Date.now() + SETTLED_RETENTION_MS;
  };

  const expire = (id: string, login: Login) => {
    if (login.state.status !== "pending") return;
    settle(id, { status: "failed", message: "login expired" });
    login.handle.cancel();
  };

  // A pending login is ended by its timer; this forgets the settled ones nobody polls any more.
  const sweep = (now: number) => {
    for (const [id, login] of logins) {
      if (now < login.expiresAt) continue;
      if (login.state.status === "pending") expire(id, login);
      else logins.delete(id);
    }
  };

  const owned = (c: Context<E>, id: string) => {
    sweep(Date.now());
    const { tenantId, userId } = options.caller(c);
    const login = logins.get(id);
    return login?.tenantId === tenantId && login.userId === userId
      ? login
      : undefined;
  };

  // A sign-in never replaces a credential: changing one is the credential routes' business, under
  // their own grant.
  async function nameTaken(tenantId: string, name: string) {
    const [found] = await options.db
      .select({ id: credential.id })
      .from(credential)
      .where(and(eq(credential.tenantId, tenantId), eq(credential.name, name)))
      .limit(1);
    return found !== undefined;
  }

  async function persist(
    login: Login,
    name: string,
    entry: OAuthLoginProvider,
    tokens: BaseTokens,
  ): Promise<string> {
    const metadata = {
      ...entry.metadata?.(tokens),
      [OAUTH_PROVIDER_METADATA_KEY]: login.provider,
    };
    const stored = await vault.put({
      tenantId: login.tenantId,
      name,
      material: oauthMaterial(tokens, accountIdOf(tokens, metadata)),
      metadata,
    });
    return stored.id;
  }

  app.get("/oauth-logins/providers", options.requireGrant, (c) =>
    c.json({ providers: Object.keys(options.providers) }),
  );

  app.post("/oauth-logins", options.requireGrant, async (c: Context<E>) => {
    const body = startBody(await c.req.json().catch(() => undefined));
    if (body === undefined)
      return c.json(
        failure("invalid_request", "provider and credentialName are required"),
        400,
      );
    const entry = Object.hasOwn(options.providers, body.provider)
      ? options.providers[body.provider]
      : undefined;
    if (entry === undefined)
      return c.json(
        failure("unknown_provider", "No such sign-in provider"),
        404,
      );
    const { tenantId, userId } = options.caller(c);
    if (await nameTaken(tenantId, body.credentialName))
      return c.json(
        failure(
          "credential_name_taken",
          "The tenant already has a credential of that name",
        ),
        409,
      );

    sweep(Date.now());
    const liveId = live.get(body.provider);
    const running = liveId === undefined ? undefined : logins.get(liveId);
    if (liveId !== undefined && running?.state.status === "pending") {
      if (running.tenantId === tenantId && running.userId === userId)
        return c.json(
          { loginId: liveId, authorizeUrl: running.handle.authorizeUrl },
          200,
        );
      return c.json(
        failure(
          "login_in_progress",
          "Another sign-in to this provider is open",
        ),
        409,
      );
    }

    const abort = new AbortController();
    let handle: LoginHandle;
    try {
      handle = await startLogin(entry, abort.signal);
    } catch (error) {
      options.onError?.(error, { provider: body.provider });
      return c.json(
        failure("login_unavailable", "The sign-in could not be started"),
        409,
      );
    }
    const loginId = randomUUID();
    const login: Login = {
      tenantId,
      userId,
      provider: body.provider,
      handle: {
        ...handle,
        cancel: () => {
          handle.cancel();
          abort.abort();
        },
      },
      expiresAt: Date.now() + ttlMs,
      state: { status: "pending" },
    };
    login.expiry = setTimeout(() => expire(loginId, login), ttlMs);
    // The timer alone never keeps an embedded hub's process alive.
    login.expiry.unref();
    logins.set(loginId, login);
    live.set(body.provider, loginId);

    // Detached on purpose: the redirect lands minutes after this answer.
    void (async () => {
      const outcome = await handle.completed;
      if ("error" in outcome) {
        // A cancelled or expired login was settled by whatever ended it.
        if (login.state.status !== "pending") return;
        options.onError?.(outcome.error, { provider: body.provider });
        settle(loginId, { status: "failed", message: "the sign-in failed" });
        return;
      }
      try {
        const credentialId = await persist(
          login,
          body.credentialName,
          entry,
          outcome.tokens,
        );
        settle(loginId, { status: "completed", credentialId });
      } catch (error) {
        options.onError?.(error, { provider: body.provider });
        settle(loginId, {
          status: "failed",
          message:
            error instanceof CredentialNameTakenError
              ? "the tenant already has a credential of that name"
              : "the tokens could not be stored",
        });
      }
    })();
    return c.json({ loginId, authorizeUrl: handle.authorizeUrl }, 201);
  });

  app.get("/oauth-logins/:loginId", options.requireGrant, (c: Context<E>) => {
    const login = owned(c, c.req.param("loginId") ?? "");
    if (login === undefined)
      return c.json(failure("not_found", "No such sign-in"), 404);
    return c.json(login.state);
  });

  app.delete(
    "/oauth-logins/:loginId",
    options.requireGrant,
    (c: Context<E>) => {
      const loginId = c.req.param("loginId") ?? "";
      const login = owned(c, loginId);
      if (login === undefined)
        return c.json(failure("not_found", "No such sign-in"), 404);
      if (login.state.status === "pending") {
        settle(loginId, { status: "cancelled" });
        login.handle.cancel();
      }
      return c.body(null, 204);
    },
  );

  return {
    close() {
      for (const [id, login] of logins) expire(id, login);
    },
  };
}
