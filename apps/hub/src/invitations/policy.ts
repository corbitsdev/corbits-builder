import { mayDelegate, type Grant } from "../access/index.ts";
import { RequestError } from "../http/errors.ts";

export function invitationDeadline(value: string, now: Date): Date {
  const date = new Date(value);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString() !== value ||
    date <= now
  )
    throw new RequestError(400, "invalid_invitation_deadline");
  return date;
}

export function invitationState(
  row: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date,
): "pending" | "activated" | "expired" | "revoked" {
  if (row.revokedAt) return "revoked";
  if (row.acceptedAt) return "activated";
  return row.expiresAt <= now ? "expired" : "pending";
}

/** An invitation may hand out only a role its issuer could delegate. */
export function assertInvitationDelegation(
  issuerGrants: readonly Grant[],
  roleGrants: readonly Grant[],
): void {
  if (!mayDelegate(issuerGrants, roleGrants))
    throw new RequestError(403, "invitation_delegation_refused");
}
