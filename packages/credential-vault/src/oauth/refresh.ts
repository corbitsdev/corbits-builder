// Renewing OAuth credentials before they expire. Nothing renews a token at the moment it is used, so
// a token that lapsed between uses would fail the next call; a timer walks the due rows instead and
// renews each while it is still valid.
import { and, eq, inArray, isNotNull, lte, sql } from "drizzle-orm";
import type { CredentialCipher, VaultDb } from "../types.ts";
import { credential } from "../schema.ts";
import { openMaterial } from "../store.ts";
import {
  OAuthMissingRefreshTokenError,
  OAuthTokenEndpointError,
  presentRefreshToken,
  type BaseTokens,
} from "./client.ts";
import type { OAuthLoginProviders } from "./login.ts";
import {
  accountIdOf,
  OAUTH_PROVIDER_METADATA_KEY,
  oauthMaterial,
  writeOAuthTokens,
} from "./token-store.ts";

export type DueCredential = {
  readonly id: string;
  readonly tenantId: string;
  readonly provider: string;
};
export type ClaimedCredential = {
  readonly id: string;
  readonly tenantId: string;
  readonly expiresAt: Date | null;
  readonly refreshSecret: string;
  readonly metadata: Record<string, string>;
};
export type OAuthRefreshStore = {
  listDue(
    dueBefore: Date,
    providers: readonly string[],
  ): Promise<readonly DueCredential[]>;
  /** Runs `refresh` holding the credential, so two hubs never refresh one token at once. */
  claim(
    credentialId: string,
    refresh: (row: ClaimedCredential) => Promise<{
      tokens: BaseTokens;
      metadata: Record<string, string>;
    } | null>,
  ): Promise<boolean>;
};

export type OAuthTokenRefresher = { start(): void; stop(): void };

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_MARGIN_MS = 10 * 60 * 1000;

// Only `invalid_grant` (RFC 6749, 5.2) says the refresh token itself is dead and a new sign-in is
// the fix; a grant with no refresh token is the same. Anything else (429, 408, a 401
// `invalid_client`, 5xx, the network) is tried again on the next pass.
function needsSignIn(error: unknown): boolean {
  if (error instanceof OAuthMissingRefreshTokenError) return true;
  return (
    error instanceof OAuthTokenEndpointError && error.detail === "invalid_grant"
  );
}

// Metadata is any JSON the host wrote; a refresh reads only its string values.
const stringMetadata = (metadata: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(metadata).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );

/**
 * Due rows and the row claim over the vault's table. The claim takes `FOR UPDATE SKIP LOCKED` inside
 * the transaction that also writes the new tokens, so two hubs ticking at once never both refresh
 * one credential: the second skips the row rather than waiting for it.
 */
export function createOAuthRefreshStore(internals: {
  readonly db: VaultDb;
  readonly cipher: CredentialCipher;
}): OAuthRefreshStore {
  const providerKey = sql<string>`${credential.metadata} ->> ${OAUTH_PROVIDER_METADATA_KEY}`;
  return {
    async listDue(dueBefore, providers) {
      // Only a provider the host registered renews a row: the provider a row names is metadata, and
      // a row naming an unknown one has no refresh call to send its token to.
      if (providers.length === 0) return [];
      return internals.db
        .select({
          id: credential.id,
          tenantId: credential.tenantId,
          provider: providerKey,
        })
        .from(credential)
        .where(
          and(
            eq(credential.kind, "oauth"),
            eq(credential.status, "active"),
            isNotNull(credential.expiresAt),
            lte(credential.expiresAt, dueBefore),
            inArray(providerKey, [...providers]),
          ),
        );
    },

    async claim(credentialId, refresh) {
      const outcome = await internals.db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(credential)
          .where(eq(credential.id, credentialId))
          .for("update", { skipLocked: true })
          .limit(1);
        if (
          row === undefined ||
          row.kind !== "oauth" ||
          row.status !== "active"
        )
          return false;
        const material = await openMaterial(
          internals.cipher,
          row.id,
          row.sealedMaterial,
        );
        if (material.kind !== "oauth") return false;
        const refreshSecret = presentRefreshToken(material.refreshToken);
        if (refreshSecret === undefined) {
          // Nothing can renew it. Once it has lapsed it is marked expired, so it stops resolving and
          // stops being listed, and a new sign-in replaces it.
          if (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now())
            await tx
              .update(credential)
              .set({ status: "expired", updatedAt: new Date() })
              .where(eq(credential.id, credentialId));
          return false;
        }
        let result: Awaited<ReturnType<typeof refresh>>;
        try {
          result = await refresh({
            id: row.id,
            tenantId: row.tenantId,
            expiresAt: row.expiresAt,
            refreshSecret,
            metadata: stringMetadata(row.metadata),
          });
        } catch (error) {
          if (!needsSignIn(error)) throw error;
          // Committed, not rolled back: the row needs a sign-in either way.
          await tx
            .update(credential)
            .set({ status: "expired", updatedAt: new Date() })
            .where(eq(credential.id, credentialId));
          return { rejected: error };
        }
        if (result === null) return false;
        const metadata = { ...row.metadata, ...result.metadata };
        const tokens: BaseTokens = {
          ...result.tokens,
          // A refresh answer may issue no new refresh token; the one just redeemed stays.
          refresh: presentRefreshToken(result.tokens.refresh) ?? refreshSecret,
        };
        await writeOAuthTokens(
          internals.cipher,
          tx,
          credentialId,
          oauthMaterial(
            tokens,
            accountIdOf(tokens, metadata) ?? material.accountId,
          ),
          metadata,
        );
        return true;
      });
      if (typeof outcome === "object") throw outcome.rejected;
      return outcome;
    },
  };
}

type TickerOptions = {
  readonly providers: OAuthLoginProviders;
  readonly intervalMs?: number;
  readonly marginMs?: number;
  readonly onRefreshed?: (context: {
    tenantId: string;
    credentialId: string;
  }) => void | Promise<void>;
  readonly onError?: (
    error: unknown,
    context: { provider?: string; credentialId?: string },
  ) => void;
};

async function refreshOne(
  store: OAuthRefreshStore,
  options: TickerOptions,
  due: DueCredential,
): Promise<void> {
  const entry = Object.hasOwn(options.providers, due.provider)
    ? options.providers[due.provider]
    : undefined;
  const renew = entry?.refresh;
  // A provider that cannot refresh leaves its credentials to a new sign-in.
  if (entry === undefined || renew === undefined) return;
  const deadline = Date.now() + (options.marginMs ?? DEFAULT_MARGIN_MS);
  try {
    const written = await store.claim(due.id, async (row) => {
      // Checked again under the lock: another hub may have renewed it since it was listed.
      if (row.expiresAt === null || row.expiresAt.getTime() > deadline)
        return null;
      const tokens = await renew(row.refreshSecret, Date.now());
      // What the first exchange established (an account id, say) is kept when a refresh omits it.
      return {
        tokens,
        metadata: { ...row.metadata, ...entry.metadata?.(tokens) },
      };
    });
    if (written)
      await options.onRefreshed?.({
        tenantId: due.tenantId,
        credentialId: due.id,
      });
  } catch (error) {
    options.onError?.(error, { provider: due.provider, credentialId: due.id });
  }
}

/** The timer and the per-credential decisions, over any store. */
export function createRefreshTicker(
  store: OAuthRefreshStore,
  options: TickerOptions,
): OAuthTokenRefresher {
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const marginMs = options.marginMs ?? DEFAULT_MARGIN_MS;
  let timer: ReturnType<typeof setInterval> | undefined;
  let ticking = false;
  let stopped = true;

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const due = await store.listDue(
        new Date(Date.now() + marginMs),
        Object.keys(options.providers),
      );
      for (const candidate of due) {
        if (stopped) break;
        await refreshOne(store, options, candidate);
      }
    } catch (error) {
      options.onError?.(error, {});
    } finally {
      ticking = false;
    }
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      // The first pass runs at once, so a token that lapsed while the hub was down is renewed before
      // the first run asks for it.
      void (async () => {
        await tick();
        if (!stopped) timer = setInterval(() => void tick(), intervalMs);
      })();
    },
    stop() {
      stopped = true;
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    },
  };
}
