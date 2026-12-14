// Writing OAuth tokens onto a credential row. Sign-in and refresh share this one write, so a renewed
// credential is indistinguishable from a freshly signed-in one.
import { eq } from "drizzle-orm";
import type {
  CredentialCipher,
  CredentialMaterial,
  VaultDb,
} from "../types.ts";
import { credential } from "../schema.ts";
import { sealMaterial } from "../store.ts";
import type { BaseTokens } from "./client.ts";

/**
 * Credential metadata naming the registered provider entry the tokens were minted by. The refresher
 * renews a credential only through the entry this names.
 */
export const OAUTH_PROVIDER_METADATA_KEY = "oauthProvider";

type OAuthMaterial = Extract<CredentialMaterial, { kind: "oauth" }>;

export function oauthMaterial(
  tokens: BaseTokens,
  accountId: string | undefined,
): OAuthMaterial {
  return {
    kind: "oauth",
    accessToken: tokens.access,
    ...(tokens.refresh === undefined ? {} : { refreshToken: tokens.refresh }),
    ...(accountId === undefined ? {} : { accountId }),
    ...(tokens.expiresAt === undefined
      ? {}
      : { expiresAt: new Date(tokens.expiresAt) }),
  };
}

/** A provider's tokens may carry the account they belong to, which some APIs want on every call. */
export function accountIdOf(
  tokens: BaseTokens,
  metadata: Record<string, unknown>,
): string | undefined {
  const fromTokens = (tokens as { accountId?: unknown }).accountId;
  if (typeof fromTokens === "string" && fromTokens.length > 0)
    return fromTokens;
  const fromMetadata = metadata["accountId"];
  return typeof fromMetadata === "string" && fromMetadata.length > 0
    ? fromMetadata
    : undefined;
}

export async function writeOAuthTokens(
  cipher: CredentialCipher,
  db: VaultDb | Parameters<Parameters<VaultDb["transaction"]>[0]>[0],
  credentialId: string,
  material: OAuthMaterial,
  metadata: Record<string, unknown>,
): Promise<void> {
  await db
    .update(credential)
    .set({
      kind: "oauth",
      sealedMaterial: await sealMaterial(cipher, credentialId, material),
      expiresAt: material.expiresAt ?? null,
      status: "active",
      metadata,
      updatedAt: new Date(),
    })
    .where(eq(credential.id, credentialId));
}
