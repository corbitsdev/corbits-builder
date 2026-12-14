import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { authSchema } from "../db/auth-schema.ts";
import { drizzleDb, readDoc, writeDoc } from "../db/db.ts";
import { env } from "../db/environment.ts";
import { rolesIn, type Store, type Workspace } from "../db/store.ts";

export type AuthUser = {
  id: string;
  name: string;
  email: string;
};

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

export type ServerAuthOptions = {
  baseURL: string;
  secret: string;
  trustedOrigins: string[];
};

export function createServerAuth(store: Store, options: ServerAuthOptions) {
  return betterAuth({
    baseURL: options.baseURL,
    basePath: "/api/auth",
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
