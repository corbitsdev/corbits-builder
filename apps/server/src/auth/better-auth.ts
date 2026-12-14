import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { authSchema, user as userTable } from "../db/auth-schema.ts";
import { drizzleDb, readDoc, writeDoc } from "../db/db.ts";
import { env } from "../db/environment.ts";
import { rolesIn, type Store, type Workspace } from "../db/store.ts";

export type AuthUser = {
  id: string;
  name: string;
  email: string;
};

export const SINGLE_USER: AuthUser = {
  id: "local-owner",
  name: "Local Owner",
  email: "owner@localhost",
};

const AUTH_SECRET_KEY = "auth_secret";
const LOCAL_SESSION_COOKIE = "builder_local_session";
const LOCAL_SESSION_SECRET = randomBytes(32);
const LOCAL_SESSION_TTL_SECONDS = 24 * 60 * 60;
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

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const equals = part.indexOf("=");
    if (equals === -1) continue;
    if (part.slice(0, equals).trim() === name) return part.slice(equals + 1).trim();
  }
  return undefined;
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
  const isHttps = isDirectHttps(request);
  return `${LOCAL_SESSION_COOKIE}=${nonce}.${String(expiresAtSec)}.${signature}; Max-Age=${String(LOCAL_SESSION_TTL_SECONDS)}; Path=/; HttpOnly; SameSite=Lax${isHttps ? "; Secure" : ""}`;
}

export function clearLocalSessionCookie(request: Request): string {
  const value = readCookie(request, LOCAL_SESSION_COOKIE);
  if (value) {
    const parsed = parseLocalSession(value);
    const nowSec = Math.floor(Date.now() / 1000);
    pruneRevokedLocalNonces(nowSec);
    if (parsed && parsed.expiresAtSec > nowSec) {
      revokedLocalNonces.set(parsed.nonce, parsed.expiresAtSec);
    }
  }
  const isHttps = isDirectHttps(request);
  return `${LOCAL_SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${isHttps ? "; Secure" : ""}`;
}

export function hasValidLocalSession(request: Request): boolean {
  const value = readCookie(request, LOCAL_SESSION_COOKIE);
  if (!value) return false;
  const parsed = parseLocalSession(value);
  if (!parsed) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (parsed.expiresAtSec <= nowSec) return false;
  pruneRevokedLocalNonces(nowSec);
  if (revokedLocalNonces.has(parsed.nonce)) return false;
  const provided = Buffer.from(parsed.signatureHex, "hex");
  const expected = signLocalSession(parsed.nonce, parsed.expiresAtSec);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export async function resolveAuthSecret(): Promise<string> {
  if (env.BETTER_AUTH_SECRET !== undefined) return env.BETTER_AUTH_SECRET;
  const saved = await readDoc<string>(AUTH_SECRET_KEY);
  if (typeof saved === "string" && saved.length >= 32) return saved;
  const generated = randomBytes(32).toString("hex");
  await writeDoc(AUTH_SECRET_KEY, generated);
  return generated;
}

export function trustedOriginsFor(port: number, baseURL: string): string[] {
  const parsed = new URL(baseURL);
  const origins = new Set<string>([parsed.origin]);
  if (env.UI_PUBLIC_URL !== undefined) origins.add(new URL(env.UI_PUBLIC_URL).origin);
  if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
    origins.add(`http://localhost:${String(port)}`);
    origins.add(`http://127.0.0.1:${String(port)}`);
    origins.add("http://localhost:5173");
    origins.add("http://127.0.0.1:5173");
    origins.add("http://localhost:5174");
    origins.add("http://127.0.0.1:5174");
  }
  return [...origins];
}

/** Creates a personal workspace on first sign-up without auto-accepting pending invitations. */
export async function ensurePersonalWorkspace(store: Store, userId: string): Promise<Workspace> {
  const existing = store.state.workspaces.find((workspace) => rolesIn(store.state, workspace.id, userId).length > 0);
  if (existing) return existing;
  const workspace: Workspace = {
    id: `ws-${crypto.randomUUID().slice(0, 8)}`,
    name: "Workspace",
    ownerId: userId,
    createdAt: new Date().toISOString(),
  };
  store.state.workspaces.push(workspace);
  await store.save();
  return workspace;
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

export type ServerAuthOptions = {
  baseURL: string;
  secret: string;
  trustedOrigins: string[];
};

export function createServerAuth(store: Store, options: ServerAuthOptions) {
  return betterAuth({
    baseURL: options.baseURL,
    secret: options.secret,
    trustedOrigins: options.trustedOrigins,
    advanced: {
      database: { generateId: () => crypto.randomUUID().replaceAll("-", "") },
    },
    database: drizzleAdapter(drizzleDb, {
      provider: "pg",
      schema: authSchema,
    }),
    emailAndPassword: {
      enabled: true,
    },
    rateLimit: {
      enabled: true,
      customRules: {
        "/get-session": false,
        "/sign-out": false,
      },
    },
    databaseHooks: {
      user: {
        create: {
          async after(createdUser) {
            await ensurePersonalWorkspace(store, createdUser.id);
          },
        },
      },
    },
  });
}

export type ServerAuth = ReturnType<typeof createServerAuth>;
