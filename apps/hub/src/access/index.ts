// Who a request is and what it may do: the session, the tenant it addresses, the person's
// membership along that tenant's chain, and grant checks over the membership's roles. Every hub
// route that acts for a person sits behind these.
import type { Context, Env, MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { getLogger } from "@corbits-builder/log";
import { accessRefusals } from "../config/install-root.ts";
import type { DatabaseExecutor } from "../db/index.ts";
import type { Actor } from "../lib/actor.ts";
import { RequestError } from "../http/errors.ts";
import { tenantRefusal } from "../http/refusal.ts";
import { allows, type Grant } from "./evaluate.ts";
import {
  resolveAccess,
  type Access,
  type MembershipRow,
  type TenantRow,
} from "./tenancy.ts";

export type { Grant } from "./evaluate.ts";
export { allows, mayDelegate } from "./evaluate.ts";
export { ensureInstallRoot, joinInstallRoot } from "./install-root.ts";
export {
  OWNER_ROLE,
  ADMIN_ROLE,
  MEMBER_ROLE,
  WORKSPACE_CREATOR_ROLE,
} from "./roles.ts";
export {
  addMember,
  createChildTenant,
  resolveAccess,
  tenantChain,
  tenantChainIds,
  type Access,
  type MembershipRow,
  type TenantKind,
  type TenantRow,
} from "./tenancy.ts";

const log = getLogger(["corbits-builder", "hub", "access"]);

/** The signed-in person, as better-auth answers a session. */
export type SessionUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null | undefined;
  createdAt: Date;
  updatedAt: Date;
};

export type SessionInfo = {
  id: string;
  userId: string;
  token: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
  ipAddress?: string | null | undefined;
  userAgent?: string | null | undefined;
};

export type GetSession = (
  headers: Headers,
) => Promise<{ user: SessionUser; session: SessionInfo } | null>;

export type SessionEnv = Env & {
  Variables: { user: SessionUser | null; session: SessionInfo | null };
};

export type AccessEnv = Env & {
  Variables: SessionEnv["Variables"] & {
    tenant: TenantRow;
    /** The person's nearest membership along the tenant's chain. */
    membership: MembershipRow;
    /** Every grant of the person's roles along the chain. */
    grants: readonly Grant[];
  };
};

type Refusal = keyof typeof accessRefusals;
const REFUSAL_STATUS = {
  unauthorized: 401,
  missingTenant: 400,
  tenantNotFound: 404,
  notMember: 403,
  inactive: 403,
  forbidden: 403,
} as const satisfies Record<Refusal, number>;
const REFUSAL_CODE = {
  unauthorized: "unauthorized",
  missingTenant: "bad_request",
  tenantNotFound: "not_found",
  notMember: "forbidden",
  inactive: "forbidden",
  forbidden: "forbidden",
} as const satisfies Record<Refusal, string>;

/** The `{ error: { code, message } }` answer to a request refused here. */
export const refuse = (c: Context, refusal: Refusal): Response =>
  tenantRefusal(
    c,
    REFUSAL_STATUS[refusal],
    REFUSAL_CODE[refusal],
    accessRefusals[refusal],
  );

/** Sets `user` and `session` from the request's cookie or signed bearer; null for neither. */
export function sessionMiddleware(
  getSession: GetSession,
): MiddlewareHandler<SessionEnv> {
  return async (c, next) => {
    const result = await getSession(c.req.raw.headers);
    c.set("user", result?.user ?? null);
    c.set("session", result?.session ?? null);
    await next();
  };
}

/** 401 unless the request is signed in. */
export const requireSession: MiddlewareHandler<SessionEnv> = async (
  c,
  next,
) => {
  if (!c.get("user")) return refuse(c, "unauthorized");
  await next();
};

/** Sets the request's tenant, membership and grants from an access that is `ok`. */
function setAccess(
  c: Context<AccessEnv>,
  access: Extract<Access, { kind: "ok" }>,
) {
  c.set("tenant", access.tenant);
  c.set("membership", access.membership);
  c.set("grants", access.grants);
}

/** Resolves `:tenantId` to the tenant and the signed-in person's access to it. */
export function resolveTenant(
  db: DatabaseExecutor,
): MiddlewareHandler<AccessEnv> {
  return async (c, next) => {
    const user = c.get("user");
    if (!user) return refuse(c, "unauthorized");
    const tenantId = c.req.param("tenantId");
    if (!tenantId) return refuse(c, "missingTenant");
    const access = await resolveAccess(db, tenantId, user.id);
    switch (access.kind) {
      case "tenant_not_found":
        return refuse(c, "tenantNotFound");
      case "not_member":
        return refuse(c, "notMember");
      case "inactive":
        log.info("Membership {membershipId} is {status}; access refused", {
          membershipId: access.membership.id,
          status: access.membership.status,
        });
        return refuse(c, "inactive");
      case "ok":
        setAccess(c, access);
        return next();
    }
  };
}

/**
 * Moves the request into `tenantId` when the signed-in person has access there, as `resolveTenant`
 * would; without access the request stays in the tenant already resolved.
 */
export async function enterTenant(
  db: DatabaseExecutor,
  c: Context<AccessEnv>,
  tenantId: string,
): Promise<void> {
  const user = c.get("user");
  if (!user) return;
  const access = await resolveAccess(db, tenantId, user.id);
  if (access.kind === "ok") setAccess(c, access);
}

/** 403 unless the person's grants in the resolved tenant allow `action` on `resource`. */
export const requireGrant = (
  resource: string,
  action: string,
): MiddlewareHandler<AccessEnv> =>
  createMiddleware<AccessEnv>(async (c, next) => {
    if (allows(c.get("grants"), resource, action)) return next();
    log.info("Authorization denied: {resource} {action}", {
      membershipId: c.get("membership").id,
      tenantId: c.get("tenant").id,
      resource,
      action,
    });
    return refuse(c, "forbidden");
  });

/**
 * Throws the 403 RequestError unless the person's grants in the resolved tenant allow `action` on
 * `resource`: `requireGrant` for a resource the handler names from the request.
 */
export function assertAllowed(
  c: Context<AccessEnv>,
  resource: string,
  action: string,
): void {
  if (!allows(c.get("grants"), resource, action))
    throw new RequestError(403, "forbidden");
}

/** The person whose session the request carries, if any. */
export const sessionUserOf = (c: Context<SessionEnv>) => c.get("user")?.id;

/**
 * The signed-in person acting in the resolved tenant; the 401 `refuse` answers for none. Any router
 * mounted behind `resolveTenant` may ask, whatever environment type it declares.
 */
export const actorOf = (c: Context): Actor => {
  const resolved = c as Context<AccessEnv>;
  const user = resolved.get("user");
  if (!user) throw new HTTPException(401, { res: refuse(c, "unauthorized") });
  return { kind: "person", id: user.id, tenantId: resolved.get("tenant").id };
};

export type Allowed = (resource: string, action: string) => boolean;

/**
 * What an actor may do in its tenant. A person is held to their grants and must be an active
 * member; a run or the hub is not a principal here: what a run may do is decided by the service it
 * calls, from its role and its `run_action` row.
 */
export async function authorization(
  db: DatabaseExecutor,
  actor: Actor,
): Promise<Allowed> {
  if (actor.kind !== "person") return () => true;
  const access = await resolveAccess(db, actor.tenantId, actor.id);
  if (access.kind !== "ok") throw new RequestError(403, "forbidden");
  return (resource, action) => allows(access.grants, resource, action);
}
