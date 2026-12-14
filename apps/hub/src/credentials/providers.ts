/**
 * A credential as the wire carries it: the material a pasted key becomes, and the response that
 * describes a held credential without its secret. Where a credential is sent is pinned in its
 * sealed material; the non-secret copy of that origin or server address in its metadata is what a
 * listing reads, so a listing never opens a secret. A model key has no origin in its material, so
 * its metadata is the only record of the origin its connection may send it to.
 */
import type {
  CredentialMaterial,
  StoredCredential,
} from "@corbits-builder/credential-vault";
import type { ProviderKind } from "@corbits-builder/inference-providers";
import type {
  CredentialKey,
  CredentialResponse,
} from "@corbits-builder/schemas/settings";
import { RequestError } from "../http/errors.ts";

/** The wire protocols a model connection is called with, each served by an inference adapter. */
export const MODEL_KINDS = [
  "anthropic",
  "openai-compatible",
  "openai-responses",
  "google-genai",
  "codex",
  "xai",
] as const satisfies readonly ProviderKind[];
export const isModelKind = (plugin: string): plugin is ProviderKind =>
  (MODEL_KINDS as readonly string[]).includes(plugin);

/** Metadata keys the hub writes beside a credential's material; none of them is secret. */
export const ORIGIN_KEY = "origin";
export const DESCRIPTION_KEY = "description";

const text = (metadata: Record<string, unknown>, key: string) => {
  const value = metadata[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
};

export function credentialResponse(
  stored: StoredCredential,
): CredentialResponse {
  const pinned = text(stored.metadata, ORIGIN_KEY) ?? null;
  return {
    id: stored.id,
    tenantId: stored.tenantId,
    ownerUserId: stored.ownerUserId,
    name: stored.name,
    kind: stored.kind,
    origin: stored.kind === "ssh" ? null : pinned,
    address: stored.kind === "ssh" ? pinned : null,
    description: text(stored.metadata, DESCRIPTION_KEY) ?? null,
    expiresAt: stored.expiresAt?.toISOString() ?? null,
    status: stored.status,
    metadata: stored.metadata,
    createdAt: stored.createdAt.toISOString(),
  };
}

/** The origin of a URL a person typed, or a refusal. */
export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    throw new RequestError(400, "invalid_base_url");
  }
}

/**
 * The material a pasted key becomes, pinned to its origin, and the metadata that records that
 * origin: a bearer token or a header for a plugin's tools, else a model key.
 */
export function keyMaterial(key: CredentialKey): {
  material: CredentialMaterial;
  metadata: Record<string, string>;
} {
  const origin = originOf(key.origin);
  const metadata = { [ORIGIN_KEY]: origin };
  if (key.sends === undefined)
    return { material: { kind: "api-key", value: key.secret }, metadata };
  if (key.sends === "bearer")
    return {
      material: { kind: "http", origin, token: key.secret },
      metadata,
    };
  return {
    material: {
      kind: "http-header",
      origin,
      header: key.sends.header,
      value: key.secret,
      ...(key.sends.prefix === undefined ? {} : { prefix: key.sends.prefix }),
    },
    metadata,
  };
}
