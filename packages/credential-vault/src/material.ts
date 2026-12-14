// The material of a credential as one sealed JSON value. Checks are written by hand rather than with
// a schema library, because a schema library's summary quotes the value it refused, and here the
// value is a secret: an error names the field only.
import type { CredentialKind, CredentialMaterial } from "./types.ts";
import { sshAddressOf } from "./ssh.ts";

/** The material handed to the vault does not have the shape its kind needs. */
export class InvalidCredentialMaterialError extends Error {
  readonly field: string;
  constructor(kind: string, field: string) {
    super(`The ${kind} credential's ${field} is invalid`);
    this.name = "InvalidCredentialMaterialError";
    this.field = field;
  }
}

// RFC 9110 token characters: what a header name may be made of.
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const SSH_USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const HOST_KEY = /^SHA256:[A-Za-z0-9+/]{43}$/;

const KINDS: readonly CredentialKind[] = [
  "api-key",
  "http",
  "http-header",
  "ssh",
  "oauth",
];

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

function httpOrigin(kind: string, value: unknown): string {
  if (typeof value !== "string")
    throw new InvalidCredentialMaterialError(kind, "origin");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InvalidCredentialMaterialError(kind, "origin");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new InvalidCredentialMaterialError(kind, "origin");
  return url.origin;
}

/** The material as the vault stores it: checked, with an http origin reduced to its origin. */
export function checkedMaterial(input: unknown): CredentialMaterial {
  const raw = (
    typeof input === "object" && input !== null ? input : {}
  ) as Record<string, unknown>;
  const kind = KINDS.find((known) => known === raw["kind"]);
  if (kind === undefined)
    throw new InvalidCredentialMaterialError("unknown", "kind");
  const require = (field: string): string => {
    const value = raw[field];
    if (!nonEmpty(value)) throw new InvalidCredentialMaterialError(kind, field);
    return value;
  };
  const optional = (field: string): string | undefined => {
    const value = raw[field];
    if (value === undefined) return undefined;
    if (!nonEmpty(value)) throw new InvalidCredentialMaterialError(kind, field);
    return value;
  };
  switch (kind) {
    case "api-key":
      return { kind, value: require("value") };
    case "http":
      return {
        kind,
        origin: httpOrigin(kind, raw["origin"]),
        token: require("token"),
      };
    case "http-header": {
      const header = require("header");
      if (!HEADER_NAME.test(header))
        throw new InvalidCredentialMaterialError(kind, "header");
      const prefix = optional("prefix");
      return {
        kind,
        origin: httpOrigin(kind, raw["origin"]),
        header,
        ...(prefix === undefined ? {} : { prefix }),
        value: require("value"),
      };
    }
    case "ssh": {
      const address = require("address");
      try {
        sshAddressOf(address);
      } catch {
        throw new InvalidCredentialMaterialError(kind, "address");
      }
      const user = require("user");
      if (!SSH_USER.test(user))
        throw new InvalidCredentialMaterialError(kind, "user");
      const hostKey = require("hostKey");
      if (!HOST_KEY.test(hostKey))
        throw new InvalidCredentialMaterialError(kind, "hostKey");
      return {
        kind,
        address,
        user,
        privateKey: require("privateKey"),
        hostKey,
      };
    }
    case "oauth": {
      const refreshToken = optional("refreshToken");
      const accountId = optional("accountId");
      const expiresAt = raw["expiresAt"];
      if (
        expiresAt !== undefined &&
        !(expiresAt instanceof Date && !Number.isNaN(expiresAt.getTime()))
      )
        throw new InvalidCredentialMaterialError(kind, "expiresAt");
      return {
        kind,
        accessToken: require("accessToken"),
        ...(refreshToken === undefined ? {} : { refreshToken }),
        ...(accountId === undefined ? {} : { accountId }),
        ...(expiresAt === undefined ? {} : { expiresAt }),
      };
    }
  }
}

/** The JSON sealed into a row. A Date is written as its ISO string. */
export function serializeMaterial(material: CredentialMaterial): string {
  return JSON.stringify(material);
}

/** Reads sealed JSON back, checking it as a write would. */
export function parseMaterial(json: string): CredentialMaterial {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    // A parser diagnostic can quote the secret.
    throw new InvalidCredentialMaterialError("stored", "material");
  }
  if (
    typeof raw === "object" &&
    raw !== null &&
    "kind" in raw &&
    raw.kind === "oauth" &&
    "expiresAt" in raw &&
    typeof raw.expiresAt === "string"
  )
    return checkedMaterial({ ...raw, expiresAt: new Date(raw.expiresAt) });
  return checkedMaterial(raw);
}

/** When the material itself says the credential stops working; only OAuth tokens do. */
export const materialExpiresAt = (material: CredentialMaterial): Date | null =>
  material.kind === "oauth" ? (material.expiresAt ?? null) : null;
