import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { user as userTable } from "../db/auth-schema.ts";
import { drizzleDb } from "../db/db.ts";
import { defaultDataDirectory, env } from "../db/environment.ts";
import type { Store } from "../db/store.ts";
import { ensurePersonalWorkspace, type AuthUser } from "./workspace.ts";

export const SINGLE_USER: AuthUser = {
  id: "local-owner",
  name: "Local Owner",
  email: "owner@localhost",
};

const LOCAL_SESSION_COOKIE = "builder_local_session";
// Chrome caps cookie Max-Age at 400 days; local single-user sessions never expire server-side.
const LOCAL_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

function writeLocalSessionSecret(secret: Buffer): void {
  if (env.BUILDER_DB_PATH === ":memory:") return;
  const dataDirectory = defaultDataDirectory();
  const secretPath = join(dataDirectory, ".local-session-secret");
  const tempPath = join(
    dataDirectory,
    `.local-session-secret.${randomBytes(6).toString("hex")}.tmp`,
  );
  try {
    mkdirSync(dataDirectory, { recursive: true });
    writeFileSync(tempPath, `${secret.toString("hex")}\n`, { mode: 0o600 });
    renameSync(tempPath, secretPath);
  } catch {
    // Keep the rotated secret in memory if the data directory is read-only.
  }
}

function loadLocalSessionSecret(): Buffer {
  // Keep tests and :memory: runs isolated in memory; persist for real data directories so
  // server restarts never log out an open browser tab.
  if (env.BUILDER_DB_PATH === ":memory:") return randomBytes(32);
  const dataDirectory = defaultDataDirectory();
  const secretPath = join(dataDirectory, ".local-session-secret");
  try {
    const existing = readFileSync(secretPath, "utf8").trim();
    if (/^[0-9a-f]{64}$/i.test(existing)) {
      return Buffer.from(existing, "hex");
    }
  } catch {
    // Missing or unreadable; create below.
  }
  const secret = randomBytes(32);
  try {
    mkdirSync(dataDirectory, { recursive: true });
    writeFileSync(secretPath, `${secret.toString("hex")}\n`, {
      mode: 0o600,
      flag: "wx",
    });
  } catch (cause) {
    if (
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      cause.code === "EEXIST"
    ) {
      try {
        const existing = readFileSync(secretPath, "utf8").trim();
        if (/^[0-9a-f]{64}$/i.test(existing)) {
          return Buffer.from(existing, "hex");
        }
      } catch {
        // Fall back to in-memory secret.
      }
    }
  }
  return secret;
}

let localSessionSecret = loadLocalSessionSecret();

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
  if (
    candidate.length === 0 ||
    candidate.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(candidate)
  )
    return false;
  const provided = Buffer.from(candidate, "hex");
  const expected = Buffer.from(active, "hex");
  if (
    provided.length !== expected.length ||
    !timingSafeEqual(provided, expected)
  )
    return false;
  localBootToken = undefined;
  localBootTokenConsumed = true;
  return true;
}

function readLocalSessionCookie(request: Request): string | null {
  const header = request.headers.get("cookie");
  return header ? new Bun.CookieMap(header).get(LOCAL_SESSION_COOKIE) : null;
}

function signLocalSession(nonce: string, expiresAtSec: number): Buffer {
  return createHmac("sha256", localSessionSecret)
    .update(`${nonce}.${String(expiresAtSec)}`)
    .digest();
}

function parseLocalSession(
  value: string,
): { nonce: string; expiresAtSec: number; signatureHex: string } | undefined {
  const parts = value.split(".");
  if (parts.length !== 3) return undefined;
  const [nonce = "", expiresRaw = "", signatureHex = ""] = parts;
  if (
    !/^[0-9a-f]+$/i.test(nonce) ||
    !/^\d+$/.test(expiresRaw) ||
    !/^[0-9a-f]+$/i.test(signatureHex) ||
    signatureHex.length % 2 !== 0
  ) {
    return undefined;
  }
  const expiresAtSec = Number(expiresRaw);
  if (!Number.isSafeInteger(expiresAtSec)) return undefined;
  return { nonce, expiresAtSec, signatureHex };
}

function verifyLocalSession(parsed: {
  nonce: string;
  expiresAtSec: number;
  signatureHex: string;
}): boolean {
  const provided = Buffer.from(parsed.signatureHex, "hex");
  const expected = signLocalSession(parsed.nonce, parsed.expiresAtSec);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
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
  // 0 denotes a non-expiring local single-user session (valid until explicit sign-out).
  const expiresAtSec = 0;
  const signature = signLocalSession(nonce, expiresAtSec).toString("hex");
  return new Bun.Cookie(
    LOCAL_SESSION_COOKIE,
    `${nonce}.${String(expiresAtSec)}.${signature}`,
    {
      maxAge: LOCAL_COOKIE_MAX_AGE_SECONDS,
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: isDirectHttps(request),
    },
  ).serialize();
}

export function clearLocalSessionCookie(request: Request): string {
  const value = readLocalSessionCookie(request);
  if (value !== null) {
    const parsed = parseLocalSession(value);
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      parsed &&
      (parsed.expiresAtSec === 0 || parsed.expiresAtSec > nowSec) &&
      verifyLocalSession(parsed)
    ) {
      // Rotate and persist the signing key so every prior local cookie stays invalid across restarts.
      localSessionSecret = randomBytes(32);
      writeLocalSessionSecret(localSessionSecret);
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

function readValidLocalSession(
  request: Request,
): { nonce: string; expiresAtSec: number } | undefined {
  const value = readLocalSessionCookie(request);
  if (value === null) return undefined;
  const parsed = parseLocalSession(value);
  if (!parsed) return undefined;
  const nowSec = Math.floor(Date.now() / 1000);
  if (parsed.expiresAtSec !== 0 && parsed.expiresAtSec <= nowSec)
    return undefined;
  if (!verifyLocalSession(parsed)) return undefined;
  return { nonce: parsed.nonce, expiresAtSec: parsed.expiresAtSec };
}

export function hasValidLocalSession(request: Request): boolean {
  return readValidLocalSession(request) !== undefined;
}

/** Upgrades any legacy time-limited local cookie to a non-expiring local cookie. */
export function shouldRenewLocalSession(request: Request): boolean {
  const valid = readValidLocalSession(request);
  return valid !== undefined && valid.expiresAtSec !== 0;
}

/** Ensures the default self-hosted owner exists in SQLite and holds a workspace. */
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
