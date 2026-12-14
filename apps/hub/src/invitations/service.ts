import { type } from "arktype";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { CreateInvitation } from "@corbits-builder/schemas/invitation";
import {
  addMember,
  allows,
  resolveAccess,
  tenantChain,
  type Grant,
} from "../access/index.ts";
import { orderedGrantsOfRoles, rolesOffered } from "../access/tenancy.ts";
import type { Database, DatabaseExecutor } from "../db/index.ts";
import { account, invitation, membership, role, user } from "../db/schema.ts";
import type { Actor } from "../lib/actor.ts";
import { digest } from "../lib/digest.ts";
import { canonicalJson } from "../lib/json.ts";
import { RequestError } from "../http/errors.ts";
import {
  assertInvitationDelegation,
  invitationDeadline,
  invitationState,
} from "./policy.ts";

type InvitationRow = typeof invitation.$inferSelect;

// Inviting is creating a membership; managing invitations of others is managing memberships.
const MEMBERSHIPS = "membership:*";
const roleResource = (roleId: string) => `role:${roleId}`;

async function databaseTime(tx: DatabaseExecutor): Promise<Date> {
  const rows = type({ now: "string" })
    .array()
    .assert(await tx.execute(sql`select clock_timestamp()::text as now`));
  return new Date(rows[0]!.now);
}

function invitationResponse(row: InvitationRow, now: Date) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    email: row.email,
    roleId: row.roleId,
    invitedBy: row.invitedByUserId,
    state: invitationState(row, now),
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    membershipId: row.acceptedMembershipId,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

export function createInvitationService(db: Database["db"]) {
  /** The issuer's grants in the tenant, once they may invite at all. */
  async function issuerGrants(
    tx: DatabaseExecutor,
    tenantId: string,
    userId: string,
  ): Promise<readonly Grant[]> {
    const access = await resolveAccess(tx, tenantId, userId);
    if (access.kind !== "ok" || !allows(access.grants, MEMBERSHIPS, "create"))
      throw new RequestError(403, "invitation_management_refused");
    return access.grants;
  }

  /**
   * The issuer's grants read under a share lock on their memberships, so a suspension or a role
   * change cannot land between the delegation check and the write it allows.
   */
  async function lockedIssuerGrants(
    tx: DatabaseExecutor,
    tenantId: string,
    userId: string,
  ): Promise<readonly Grant[]> {
    const chain = await tenantChain(tx, tenantId);
    await tx
      .select({ id: membership.id })
      .from(membership)
      .where(
        and(
          eq(membership.userId, userId),
          inArray(
            membership.tenantId,
            chain.map((row) => row.id),
          ),
        ),
      )
      .for("share");
    const access = await resolveAccess(tx, tenantId, userId);
    if (access.kind !== "ok")
      throw new RequestError(403, "invitation_delegation_refused");
    return access.grants;
  }

  /** The role's grants and their digest; the role must be one the tenant offers. */
  async function roleSnapshot(
    tx: DatabaseExecutor,
    tenantId: string,
    roleId: string,
  ) {
    const [current] = await tenantChain(tx, tenantId);
    if (!current) throw new RequestError(404, "invitation_role_not_found");
    const [found] = await tx
      .select({ id: role.id })
      .from(role)
      .where(and(eq(role.id, roleId), rolesOffered(current)))
      .for("share");
    if (!found) throw new RequestError(404, "invitation_role_not_found");
    const rows = await orderedGrantsOfRoles(tx, [roleId]).limit(1001);
    if (rows.length > 1000)
      throw new RequestError(403, "invitation_role_too_large");
    return { grants: rows, digest: digest(rows) };
  }

  async function currentRecipient(tx: DatabaseExecutor, userId: string) {
    const [person] = await tx
      .select({ id: user.id, email: user.email, verified: user.emailVerified })
      .from(user)
      .where(eq(user.id, userId))
      .for("share");
    if (!person?.verified)
      throw new RequestError(403, "verified_email_required");
    const [password] = await tx
      .select({ id: account.id })
      .from(account)
      .where(
        and(
          eq(account.userId, userId),
          eq(account.providerId, "credential"),
          sql`${account.password} IS NOT NULL`,
        ),
      )
      .limit(1);
    if (!password) throw new RequestError(403, "password_account_required");
    return person;
  }

  async function readForRecipient(id: string, userId: string) {
    return db.transaction(async (tx) => {
      const person = await currentRecipient(tx, userId);
      const [row] = await tx
        .select()
        .from(invitation)
        .where(
          and(
            eq(invitation.id, id),
            eq(invitation.email, person.email.trim().toLowerCase()),
          ),
        );
      if (!row) throw new RequestError(404, "invitation_not_found");
      return invitationResponse(row, await databaseTime(tx));
    });
  }

  return {
    async create(actor: Actor, value: unknown) {
      const body = CreateInvitation(value);
      if (body instanceof type.errors)
        throw new RequestError(400, "invalid_invitation");
      const email = body.email.trim().toLowerCase();
      const grants = await issuerGrants(db, actor.tenantId, actor.id);
      if (!allows(grants, roleResource(body.roleId), "read"))
        throw new RequestError(403, "invitation_management_refused");
      const payloadSha256 = digest({
        email,
        roleId: body.roleId,
        expiresAt: body.expiresAt,
      });
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${canonicalJson(["invitation", actor.tenantId, actor.id, body.idempotencyKey])},0))`,
        );
        const now = await databaseTime(tx);
        const [prior] = await tx
          .select()
          .from(invitation)
          .where(
            and(
              eq(invitation.tenantId, actor.tenantId),
              eq(invitation.invitedByUserId, actor.id),
              eq(invitation.idempotencyKey, body.idempotencyKey),
            ),
          );
        if (prior) {
          if (prior.payloadSha256 !== payloadSha256)
            throw new RequestError(409, "idempotency_key_reuse");
          return { invitation: invitationResponse(prior, now), created: false };
        }
        const locked = await lockedIssuerGrants(tx, actor.tenantId, actor.id);
        const expiresAt = invitationDeadline(body.expiresAt, now);
        const preset = await roleSnapshot(tx, actor.tenantId, body.roleId);
        assertInvitationDelegation(locked, preset.grants);
        const [row] = await tx
          .insert(invitation)
          .values({
            id: crypto.randomUUID(),
            tenantId: actor.tenantId,
            email,
            roleId: body.roleId,
            roleSha256: preset.digest,
            invitedByUserId: actor.id,
            idempotencyKey: body.idempotencyKey,
            payloadSha256,
            expiresAt,
            createdAt: now,
          })
          .returning();
        return { invitation: invitationResponse(row!, now), created: true };
      });
    },

    async list(actor: Actor) {
      const grants = await issuerGrants(db, actor.tenantId, actor.id);
      if (!allows(grants, MEMBERSHIPS, "read"))
        throw new RequestError(403, "invitation_management_refused");
      const now = new Date();
      const rows = await db
        .select()
        .from(invitation)
        .where(eq(invitation.tenantId, actor.tenantId))
        .orderBy(desc(invitation.createdAt), desc(invitation.id))
        .limit(100);
      return {
        invitations: rows.map((row) => invitationResponse(row, now)),
        limit: 100,
      };
    },

    readForRecipient,

    async accept(id: string, userId: string) {
      // The recipient binding is checked before anything else, so an id meant for someone else
      // answers as unknown.
      await readForRecipient(id, userId);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(invitation)
          .where(eq(invitation.id, id))
          .for("update");
        const person = await currentRecipient(tx, userId);
        if (!row || row.email !== person.email.trim().toLowerCase())
          throw new RequestError(404, "invitation_not_found");
        const now = await databaseTime(tx);
        const state = invitationState(row, now);
        // A replay answers with the recorded result and never restores access removed since.
        if (state === "activated") return invitationResponse(row, now);
        if (state !== "pending")
          throw new RequestError(409, "invitation_" + state);
        const grants = await lockedIssuerGrants(
          tx,
          row.tenantId,
          row.invitedByUserId,
        );
        if (
          !allows(grants, MEMBERSHIPS, "create") ||
          !allows(grants, roleResource(row.roleId), "read")
        )
          throw new RequestError(403, "invitation_delegation_refused");
        const preset = await roleSnapshot(tx, row.tenantId, row.roleId);
        if (preset.digest !== row.roleSha256)
          throw new RequestError(409, "invitation_role_changed");
        assertInvitationDelegation(grants, preset.grants);
        const [existing] = await tx
          .select()
          .from(membership)
          .where(
            and(
              eq(membership.tenantId, row.tenantId),
              eq(membership.userId, person.id),
            ),
          )
          .for("update");
        if (existing && existing.status !== "active")
          throw new RequestError(409, "invitation_membership_conflict");
        const joined = await addMember(tx, {
          tenantId: row.tenantId,
          userId: person.id,
          roleId: row.roleId,
        });
        // Locks may have waited past the deadline; refusing inside the transaction rolls the new
        // membership back too.
        const activatedAt = await databaseTime(tx);
        const [accepted] = await tx
          .update(invitation)
          .set({ acceptedAt: activatedAt, acceptedMembershipId: joined.id })
          .where(
            and(
              eq(invitation.id, row.id),
              sql`${invitation.expiresAt} > clock_timestamp()`,
            ),
          )
          .returning();
        if (!accepted) throw new RequestError(409, "invitation_expired");
        return invitationResponse(accepted, activatedAt);
      });
    },

    async revoke(actor: Actor, id: string) {
      const grants = await issuerGrants(db, actor.tenantId, actor.id);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(invitation)
          .where(
            and(eq(invitation.id, id), eq(invitation.tenantId, actor.tenantId)),
          )
          .for("update");
        if (!row) throw new RequestError(404, "invitation_not_found");
        const now = await databaseTime(tx);
        if (
          row.invitedByUserId !== actor.id &&
          !allows(grants, MEMBERSHIPS, "manage")
        )
          throw new RequestError(403, "invitation_management_refused");
        if (row.acceptedAt)
          throw new RequestError(409, "invitation_already_activated");
        if (row.revokedAt) return invitationResponse(row, now);
        await lockedIssuerGrants(tx, actor.tenantId, actor.id);
        const [revoked] = await tx
          .update(invitation)
          .set({ revokedAt: now, revokedByUserId: actor.id })
          .where(eq(invitation.id, id))
          .returning();
        return invitationResponse(revoked!, now);
      });
    },
  };
}
