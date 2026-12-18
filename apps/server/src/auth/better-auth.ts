import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { authSchema, user as userTable } from "../db/auth-schema.ts";
import { drizzleDb, readDoc, writeDoc } from "../db/db.ts";
import { env } from "../db/environment.ts";
import type { Store } from "../db/store.ts";
import { ensurePersonalWorkspace } from "./workspace.ts";

const AUTH_SECRET_KEY = "auth_secret";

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
  if (env.UI_PUBLIC_URL !== undefined)
    origins.add(new URL(env.UI_PUBLIC_URL).origin);
  if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
    origins.add(`http://localhost:${String(port)}`);
    origins.add(`http://127.0.0.1:${String(port)}`);
  }
  return [...origins];
}

export type ServerAuthOptions = {
  baseURL: string;
  secret: string;
  trustedOrigins: string[];
  /** Optional email allowlist restricting sign-ups to specific addresses. */
  allowedEmails?: readonly string[];
};

export function createServerAuth(store: Store, options: ServerAuthOptions) {
  const allowedEmails = options.allowedEmails
    ? new Set(
        options.allowedEmails
          .map((email) => email.trim().toLowerCase())
          .filter((email) => email.length > 0),
      )
    : undefined;

  return betterAuth({
    baseURL: options.baseURL,
    basePath: "/api/auth",
    secret: options.secret,
    trustedOrigins: options.trustedOrigins,
    advanced: {
      database: { generateId: () => crypto.randomUUID().replaceAll("-", "") },
    },
    database: drizzleAdapter(drizzleDb, {
      provider: "sqlite",
      schema: authSchema,
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: env.BUILDER_COLLABORATORS === false,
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
          async before(user) {
            if (env.BUILDER_COLLABORATORS === false) return false;
            if (env.BUILDER_COLLABORATORS !== true) {
              const existing = await drizzleDb
                .select({ id: userTable.id })
                .from(userTable)
                .limit(1);
              if (existing.length > 0) return false;
            }
            if (allowedEmails && allowedEmails.size > 0) {
              const normalized = user.email.trim().toLowerCase();
              if (!allowedEmails.has(normalized)) return false;
            }
            return { data: user };
          },
          async after(createdUser) {
            await ensurePersonalWorkspace(store, createdUser.id);
          },
        },
      },
    },
  });
}

export type ServerAuth = ReturnType<typeof createServerAuth>;
