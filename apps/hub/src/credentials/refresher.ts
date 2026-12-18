/**
 * Renews the hub's OAuth credentials, model logins and plugin sign-ins alike, before they expire.
 * One timer renews them all, each through the provider entry its credential's `oauthProvider`
 * names. A run reads a credential's material when its tool uses it, so a renewed token reaches the
 * next use without being handed to anyone.
 */
import { inArray } from "drizzle-orm";
import type { CredentialCipher } from "@corbits-builder/credential-vault";
import {
  createOAuthRefreshStore,
  createRefreshTicker,
  type OAuthLoginProvider,
  type OAuthLoginProviders,
  type OAuthRefreshStore,
  type OAuthTokenRefresher,
} from "@corbits-builder/credential-vault/oauth";
import { getLogger } from "@corbits-builder/log";
import { credentialProvider } from "@corbits-builder/plugin";
import type { Database } from "../db/index.ts";
import { credential } from "../db/schema.ts";

const log = getLogger(["corbits-builder", "token-refresh"]);

// The prefix of every plugin credential's provider key.
const PLUGIN = credentialProvider("");

/** The name of each of the given credentials, by id. */
export type CredentialNames = (
  ids: readonly string[],
) => Promise<ReadonlyMap<string, string>>;

/**
 * The rows due for renewal that name a provider the hub registered. A plugin's sign-in is renewed
 * only under its own name, because the provider a row names is in its metadata, which anyone who
 * may manage the credential can edit. Pointed at another plugin's entry, it would send this token
 * to that plugin's token address.
 */
export const registeredOnly = (
  store: OAuthRefreshStore,
  providers: OAuthLoginProviders,
  namesOf: CredentialNames,
): OAuthRefreshStore => ({
  ...store,
  listDue: async (dueBefore, keys) => {
    const registered = (await store.listDue(dueBefore, keys)).filter(
      ({ provider }) => Object.hasOwn(providers, provider),
    );
    const signedIn = registered.filter(({ provider }) =>
      provider.startsWith(PLUGIN),
    );
    const names =
      signedIn.length === 0
        ? new Map<string, string>()
        : await namesOf(signedIn.map(({ id }) => id));
    return registered.filter(
      ({ id, provider }) =>
        !provider.startsWith(PLUGIN) || names.get(id) === provider,
    );
  },
});

/** The names the database has for the credentials with those ids. */
export const credentialNames =
  (db: Database["db"]): CredentialNames =>
  async (ids) =>
    new Map(
      (
        await db
          .select({ id: credential.id, name: credential.name })
          .from(credential)
          .where(inArray(credential.id, [...ids]))
      ).map(({ id, name }) => [id, name]),
    );

/**
 * Starts the refresher. The hub's own routes start and finish a plugin sign-in, so its provider
 * entry has only the refresh call; the refresher never reads a login config or exchange.
 */
export function startTokenRefresher(options: {
  db: Database["db"];
  cipher: CredentialCipher;
  models: OAuthLoginProviders;
  signIns: Readonly<Record<string, Pick<OAuthLoginProvider, "refresh">>>;
}): OAuthTokenRefresher {
  const providers: OAuthLoginProviders = {
    ...options.models,
    ...(options.signIns as OAuthLoginProviders),
  };
  const refresher = createRefreshTicker(
    registeredOnly(
      createOAuthRefreshStore({ db: options.db, cipher: options.cipher }),
      providers,
      credentialNames(options.db),
    ),
    {
      providers,
      // A token endpoint may answer more than a code; only the kind of failure is kept.
      onError: (error, context) =>
        log.warn("Token refresh failed for {credentialId}: {failure}", {
          credentialId: context.credentialId ?? "unknown",
          provider: context.provider ?? "unknown",
          failure: error instanceof Error ? error.name : "unknown",
        }),
    },
  );
  refresher.start();
  return refresher;
}
