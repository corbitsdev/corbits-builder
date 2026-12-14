import { expect, test } from "bun:test";
import type { Grant } from "../access/index.ts";
import {
  assertInvitationDelegation,
  invitationDeadline,
  invitationState,
} from "./policy.ts";

const allow = (resource: string, action: string): Grant => ({
  resource,
  action,
  effect: "allow",
});
const deny = (resource: string, action: string): Grant => ({
  resource,
  action,
  effect: "deny",
});
const refused = (issuer: Grant[], role: Grant[]) =>
  expect(() => assertInvitationDelegation(issuer, role)).toThrow(
    "invitation_delegation_refused",
  );

test("a wildcard role is refused when the issuer's narrower deny lies inside it", () => {
  const issuer = [allow("source:*", "read"), deny("source:private", "read")];
  for (const role of [
    [allow("source:*", "read")],
    [allow("source:shared", "*")],
    [allow("source:p*", "read")],
    [allow("*", "read")],
    [allow("source:private", "read")],
  ])
    refused(issuer, role);
  assertInvitationDelegation(issuer, [allow("source:shared", "read")]);
  assertInvitationDelegation(issuer, [allow("source:shared-*", "read")]);
});

test("an owner invites owners, admins and members, and an admin cannot invite an owner", () => {
  const owner = [allow("*", "*")];
  const admin = [
    allow("*", "read"),
    allow("*", "create"),
    allow("*", "manage"),
  ];
  const member = [allow("*", "read")];
  assertInvitationDelegation(owner, owner);
  assertInvitationDelegation(owner, admin);
  assertInvitationDelegation(owner, member);
  assertInvitationDelegation(admin, member);
  refused(admin, owner);
  refused([...owner, deny("project:secret", "read")], member);
  assertInvitationDelegation([...owner, deny("*", "delete")], member);
});

test("an issuer with no matching allow delegates nothing but denies", () => {
  refused([], [allow("source:shared", "read")]);
  refused([deny("*", "*")], [allow("source:shared", "read")]);
  assertInvitationDelegation([], [deny("*", "*")]);
});

test("invitation deadline is an explicit future canonical UTC instant", () => {
  const now = new Date("2026-10-23T08:00:00.000Z");
  const future = "2026-10-23T08:00:00.001Z";
  expect(invitationDeadline(future, now).toISOString()).toBe(future);
  for (const value of [
    now.toISOString(),
    "2026-10-23T07:59:59.999Z",
    "2026-10-23",
    "2026-10-23T09:00:00Z",
    "2026-10-23T09:00:00.000+00:00",
    "2026-02-30T09:00:00.000Z",
    "not-a-date",
    "",
  ])
    expect(() => invitationDeadline(value, now)).toThrow(
      "invalid_invitation_deadline",
    );
});

test("invitation expiry cannot reverse an accepted or revoked terminal state", () => {
  const deadline = new Date("2026-10-23T08:00:00.000Z");
  const row = { acceptedAt: null, revokedAt: null, expiresAt: deadline };
  expect(invitationState(row, new Date(deadline.getTime() - 1))).toBe(
    "pending",
  );
  expect(invitationState(row, deadline)).toBe("expired");
  expect(invitationState({ ...row, acceptedAt: deadline }, deadline)).toBe(
    "activated",
  );
  expect(invitationState({ ...row, revokedAt: deadline }, deadline)).toBe(
    "revoked",
  );
});
