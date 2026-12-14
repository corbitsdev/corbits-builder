import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { user as userTable } from "../db/auth-schema.ts";
import { drizzleDb } from "../db/db.ts";
import { env } from "../db/environment.ts";
import type { Store } from "../db/store.ts";
import { ensurePersonalWorkspace, type AuthUser } from "./workspace.ts";

export const SINGLE_USER: AuthUser = {
  id: "local-owner",
  name: "Local Owner",
  email: "owner@localhost",
};

const LOCAL_SESSION_COOKIE = "builder_local_session";
const LOCAL_SESSION_SECRET = randomBytes(32);
const LOCAL_SESSION_TTL_SECONDS = 24 * 60 * 60;
const MAX_REVOKED_LOCAL_NONCES = 1_024;
const revokedLocalNonces = new Map<string, number>();

export function isSingleUserMode(): boolean {
  return env.BUILDER_SINGLE_USER === true;
}

let localBootToken: string | undefined;
let localBootTokenConsumed = false;

export function localBootTokenValue(): string | undefined {
  if (!isSingleUserMode() || localBootTokenConsumed) return undefined;
  localBootToken ??= randomBytes(32).toString("hex");
  return localBootToken;
}

export function consumeLocalBootToken(candidate: string): boolean {
  const active = localBootTokenValue();
  if (active === undefined) return false;
  if (candidate.length === 0 || candidate.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(candidate)) return false;
  const provided = Buffer.from(candidate, "hex");
  const expected = Buffer.from(active, "hex");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return false;
  localBootToken = undefined;
  localBootTokenConsumed = true;
  return true;
}

function readLocalSessionCookie(request: Request): string | null {
  const header = request.headers.get("cookie");
  return header ? new Bun.CookieMap(header).get(LOCAL_SESSION_COOKIE) : null;
}

function signLocalSession(nonce: string, expiresAtSec: number): Buffer {
  return createHmac("sha256", LOCAL_SESSION_SECRET).update(`${nonce}.${String(expiresAtSec)}`).digest();
}

function pruneRevokedLocalNonces(nowSec: number): void {
  for (const [nonce, expiresAtSec] of revokedLocalNonces) {
    if (expiresAtSec <= nowSec) revokedLocalNonces.delete(nonce);
  }
}

function parseLocalSession(value: string): { nonce: string; expiresAtSec: number; signatureHex: string } | undefined {
  const parts = value.split(".");
  if (parts.length !== 3) return undefined;
  const [nonce = "", expiresRaw = "", signatureHex = ""] = parts;
  if (!/^[0-9a-f]+$/i.test(nonce) || !/^\d+$/.test(expiresRaw) || !/^[0-9a-f]+$/i.test(signatureHex) || signatureHex.length % 2 !== 0) {
    return undefined;
  }
  const expiresAtSec = Number(expiresRaw);
  if (!Number.isSafeInteger(expiresAtSec)) return undefined;
  return { nonce, expiresAtSec, signatureHex };
}

function verifyLocalSession(parsed: { nonce: string; expiresAtSec: number; signatureHex: string }): boolean {
  const provided = Buffer.from(parsed.signatureHex, "hex");
  const expected = signLocalSession(parsed.nonce, parsed.expiresAtSec);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function isDirectHttps(request: Request): boolean {
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function createLocalSessionCookie(request: Request): string {
  const nonce = randomBytes(16).toString("hex");
  const expiresAtSec = Math.floor(Date.now() / 1000) + LOCAL_SESSION_TTL_SECONDS;
  const signature = signLocalSession(nonce, expiresAtSec).toString("hex");
  return new Bun.Cookie(LOCAL_SESSION_COOKIE, `${nonce}.${String(expiresAtSec)}.${signature}`, {
    maxAge: LOCAL_SESSION_TTL_SECONDS,
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isDirectHttps(request),
  }).serialize();
}

export function clearLocalSessionCookie(request: Request): string {
  const value = readLocalSessionCookie(request);
  if (value !== null) {
    const parsed = parseLocalSession(value);
    const nowSec = Math.floor(Date.now() / 1000);
    pruneRevokedLocalNonces(nowSec);
    if (
      parsed &&
      parsed.expiresAtSec > nowSec &&
      parsed.expiresAtSec <= nowSec + LOCAL_SESSION_TTL_SECONDS &&
      verifyLocalSession(parsed)
    ) {
      revokedLocalNonces.delete(parsed.nonce);
      while (revokedLocalNonces.size >= MAX_REVOKED_LOCAL_NONCES) {
        const oldest = revokedLocalNonces.keys().next().value;
        if (oldest === undefined) break;
        revokedLocalNonces.delete(oldest);
      }
      revokedLocalNonces.set(parsed.nonce, parsed.expiresAtSec);
    }
  }
  return new Bun.Cookie(LOCAL_SESSION_COOKIE, "", {
    maxAge: 0,
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isDirectHttps(request),
  }).serialize();
}

export function hasValidLocalSession(request: Request): boolean {
  const value = readLocalSessionCookie(request);
  if (value === null) return false;
  const parsed = parseLocalSession(value);
  if (!parsed) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (parsed.expiresAtSec <= nowSec) return false;
  pruneRevokedLocalNonces(nowSec);
  if (revokedLocalNonces.has(parsed.nonce)) return false;
  return verifyLocalSession(parsed);
}

/** Ensures the default self-hosted owner exists in Postgres and holds a workspace. */
export async function ensureSingleUser(store: Store): Promise<void> {
  await drizzleDb
    .insert(userTable)
    .values({
      id: SINGLE_USER.id,
      name: SINGLE_USER.name,
      email: SINGLE_USER.email,
      emailVerified: true,
    })
    .onConflictDoNothing({ target: userTable.id });
  await ensurePersonalWorkspace(store, SINGLE_USER.id);
}
