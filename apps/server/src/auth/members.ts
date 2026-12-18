import { CreateInvitation } from "@corbits-builder/schemas/invitation";
import { type } from "arktype";
import { inArray } from "drizzle-orm";
import { user as userTable } from "../db/auth-schema.ts";
import { drizzleDb } from "../db/db.ts";
import {
  invitationState,
  join,
  rolesIn,
  type Invitation,
  type Role,
  type Store,
} from "../db/store.ts";
import { WORDING } from "../projects/wording.ts";
import { personOf } from "./auth.ts";
import {
  json,
  readJsonBody,
  refuse,
  requireParam,
  type Router,
} from "./router.ts";
import type { AuthUser } from "./workspace.ts";

/** Who may hand out a role: owners any, admins all but owner, members none. */
const INVITES: Record<Role, Role[]> = {
  owner: ["owner", "admin", "member"],
  admin: ["admin", "member"],
  member: [],
};
const ROLES: readonly Role[] = ["owner", "admin", "member"];
const INVITATION_LIMIT = 100;

const isRole = (value: string): value is Role =>
  ROLES.some((role) => role === value);

async function userNamesById(
  ids: readonly string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await drizzleDb
    .select({ id: userTable.id, name: userTable.name })
    .from(userTable)
    .where(inArray(userTable.id, unique));
  return new Map(rows.map((row) => [row.id, row.name]));
}

const invitationView = (invitation: Invitation, inviterName: string) => ({
  id: invitation.id,
  tenantId: invitation.tenantId,
  email: invitation.email,
  roleId: invitation.roleId,
  invitedBy: inviterName,
  state: invitationState(invitation, Date.now()),
  expiresAt: invitation.expiresAt,
  createdAt: invitation.createdAt,
  acceptedAt: invitation.acceptedAt,
  principalId: invitation.acceptedBy,
  revokedAt: invitation.revokedAt,
});

async function invitationViewFor(invitation: Invitation) {
  const names = await userNamesById([invitation.invitedBy]);
  return invitationView(
    invitation,
    names.get(invitation.invitedBy) ?? invitation.invitedBy,
  );
}

/** The roles the signed-in person may invite into; the server has already refused non-members. */
const invitableRoles = (store: Store, request: Request, tenantId: string) => {
  const person = personOf(store, request);
  const roles = person ? rolesIn(store.state, tenantId, person.id) : [];
  return { person, may: new Set(roles.flatMap((role) => INVITES[role])) };
};

const notManager = () =>
  refuse(
    403,
    "invitation_management_refused",
    "Your role does not let you manage invitations.",
  );

/** The invitation behind a link, unless someone signed in with another email asks for it. */
const forRecipient = (
  store: Store,
  person: AuthUser | undefined,
  invitationId: string,
) => {
  const invitation = store.state.invitations.find(
    (candidate) => candidate.id === invitationId,
  );
  if (!invitation || (person && person.email !== invitation.email))
    return undefined;
  return invitation;
};

const invitationNotFound = () =>
  refuse(
    404,
    "invitation_not_found",
    "This invitation is not for the account you are signed in with.",
  );

function mountRecipientInvitations(router: Router, store: Store) {
  // Anyone holding the link may read it, so the page can ask them to sign in before accepting.
  router.get("/api/invitations/:invitationId", async (request, params) => {
    const invitationId = requireParam(params, "invitationId");
    const invitation = forRecipient(
      store,
      personOf(store, request),
      invitationId,
    );
    return invitation
      ? json(await invitationViewFor(invitation))
      : invitationNotFound();
  });

  router.post(
    "/api/invitations/:invitationId/accept",
    async (request, params) => {
      const invitationId = requireParam(params, "invitationId");
      const person = personOf(store, request);
      if (!person) return refuse(401, "unauthenticated", "Sign in first.");
      const invitation = forRecipient(store, person, invitationId);
      if (!invitation) return invitationNotFound();
      const state = invitationState(invitation, Date.now());
      if (state === "activated")
        return json(await invitationViewFor(invitation));
      if (state !== "pending")
        return refuse(
          409,
          `invitation_${state}`,
          `This invitation is ${state}.`,
        );
      type AcceptOutcome =
        | { kind: "not_found" }
        | { kind: "refused"; state: ReturnType<typeof invitationState> }
        | { kind: "ok"; invitation: Invitation };
      const result: { current: AcceptOutcome } = {
        current: { kind: "not_found" },
      };
      await store.saveState((draft) => {
        const target = draft.invitations.find(
          (candidate) => candidate.id === invitationId,
        );
        if (!target || person.email !== target.email) {
          result.current = { kind: "not_found" };
          return;
        }
        const nowMs = Date.now();
        const currentState = invitationState(target, nowMs);
        if (currentState === "activated") {
          result.current = { kind: "ok", invitation: target };
          return;
        }
        if (currentState !== "pending") {
          result.current = { kind: "refused", state: currentState };
          return;
        }
        join(draft, target, person.id, new Date(nowMs).toISOString());
        result.current = { kind: "ok", invitation: target };
      });
      const outcome = result.current;
      if (outcome.kind === "not_found") return invitationNotFound();
      if (outcome.kind === "refused") {
        return refuse(
          409,
          `invitation_${outcome.state}`,
          `This invitation is ${outcome.state}.`,
        );
      }
      return json(await invitationViewFor(outcome.invitation));
    },
  );
}

/** Invitations are links: the person who invites shares the link, the invitee accepts it signed in with the invited email. */
export function mountMembers(router: Router, store: Store) {
  router.get("/api/tenants/:tenantId/roles", (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const workspace = store.state.workspaces.find(
      (candidate) => candidate.id === tenantId,
    );
    if (!workspace) return refuse(404, "not_found", "No such workspace.");
    const at = workspace.createdAt;
    const data = ROLES.map((id) => ({
      id,
      tenantId,
      name: id,
      description: WORDING.roles[id],
      isSystem: true,
      createdAt: at,
      updatedAt: at,
    }));
    return json({ data, nextCursor: null });
  });

  router.get("/api/tenants/:tenantId/invitations", async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    if (invitableRoles(store, request, tenantId).may.size === 0)
      return notManager();
    const matched = store.state.invitations
      .filter((invitation) => invitation.tenantId === tenantId)
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, INVITATION_LIMIT);
    const names = await userNamesById(
      matched.map((invitation) => invitation.invitedBy),
    );
    const invitations = matched.map((invitation) =>
      invitationView(
        invitation,
        names.get(invitation.invitedBy) ?? invitation.invitedBy,
      ),
    );
    return json({ invitations, limit: INVITATION_LIMIT });
  });

  router.post("/api/tenants/:tenantId/invitations", async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const body = CreateInvitation(await readJsonBody(request));
    if (body instanceof type.errors)
      return refuse(400, "invalid_invitation", body.summary);
    const { person, may } = invitableRoles(store, request, tenantId);
    if (!person || may.size === 0) return notManager();
    if (!isRole(body.roleId))
      return refuse(
        404,
        "invitation_role_not_found",
        "That role does not exist.",
      );
    if (!may.has(body.roleId))
      return refuse(
        403,
        "invitation_delegation_refused",
        "You can only invite someone to a role whose access you hold yourself.",
      );
    const expires = Date.parse(body.expiresAt);
    if (Number.isNaN(expires) || expires <= Date.now())
      return refuse(
        400,
        "invalid_invitation_deadline",
        "An invitation must expire in the future.",
      );
    const invitation: Invitation = {
      id: crypto.randomUUID(),
      tenantId,
      email: body.email.trim().toLowerCase(),
      roleId: body.roleId,
      invitedBy: person.id,
      expiresAt: new Date(expires).toISOString(),
      createdAt: new Date().toISOString(),
      acceptedAt: null,
      acceptedBy: null,
      revokedAt: null,
    };
    store.state.invitations.push(invitation);
    await store.save();
    // The web app's accept page, which the person who invites shares; Builder sends no email.
    const invitationPath = `/invite/${encodeURIComponent(invitation.id)}`;
    return json(
      {
        invitation: invitationView(invitation, person.name),
        invitationPath,
        delivery: "unconfigured",
      },
      201,
    );
  });

  router.post(
    "/api/tenants/:tenantId/invitations/:invitationId/revoke",
    async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const invitationId = requireParam(params, "invitationId");
      if (invitableRoles(store, request, tenantId).may.size === 0)
        return notManager();
      const invitation = store.state.invitations.find(
        (candidate) =>
          candidate.id === invitationId && candidate.tenantId === tenantId,
      );
      if (!invitation)
        return refuse(
          404,
          "invitation_not_found",
          "No such invitation in this workspace.",
        );
      if (invitation.acceptedAt !== null)
        return refuse(
          409,
          "invitation_already_activated",
          "This invitation was already accepted.",
        );
      if (invitation.revokedAt === null) {
        invitation.revokedAt = new Date().toISOString();
        await store.save();
      }
      return json(await invitationViewFor(invitation));
    },
  );

  mountRecipientInvitations(router, store);
}
