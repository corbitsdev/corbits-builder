/**
 * What the Collaborators section does: reads the workspace's roles, its open invitations and the
 * caller's own membership from the hub's role, grant and invitation routes, and makes and
 * revokes invitations.
 *
 * The hub reads only the caller's own memberships (`/api/me/memberships`), not a member
 * directory, so the section lists you and every open invitation and says that other members
 * are not listed.
 */
import { wording } from "../../config.ts";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { productClient } from "../../api/transport.ts";
import { workspaceTenantId, type HubUser } from "../../api/auth.ts";
import { ProductApiError } from "@corbits-builder/client";
import { responseCode } from "../../human-fault.ts";
import { keys } from "../../queries/keys.ts";
import type { CollaboratorsViewProps } from "./collaborators.view.tsx";

export type CollaboratorsProps = { user: HubUser | null };

const INVITE_TTL_DAYS = 7;

function invitationLink(invitationPath: string): string {
  return new URL(invitationPath, window.location.origin).href;
}

function expiresInLabel(expiresAt: string): string {
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) return expiresAt;
  const days = Math.ceil((at - Date.now()) / 86_400_000);
  if (days <= 0) return wording.settings.collaborators.expired;
  return wording.settings.collaborators.daysLeft(days);
}

async function refusal(cause: unknown): Promise<string> {
  if (!(cause instanceof ProductApiError)) {
    if (cause instanceof Error) return cause.message;
    return String(cause);
  }
  const code = await responseCode(cause);
  if (code !== undefined) {
    const refused = wording.settings.collaborators.refused[code];
    if (refused !== undefined) return refused;
  }
  return wording.settings.collaborators.failed;
}

async function loadCollaborators() {
  try {
    const client = productClient();
    const tenantId = await workspaceTenantId();
    const [rolePage, invitePage, memberships] = await Promise.all([
      client.tenantRoles(tenantId),
      client.invitations(tenantId),
      client.memberships(),
    ]);
    const mine = memberships.data.find(
      (membership) => membership.tenantId === tenantId,
    );
    return {
      roles: rolePage.data,
      invitations: invitePage.invitations.filter(
        (row) => row.state === "pending",
      ),
      myRoles: mine?.roles.map((role) => role.name) ?? null,
    };
  } catch (cause) {
    throw new Error(await refusal(cause));
  }
}

export function useCollaborators({
  user,
}: CollaboratorsProps): CollaboratorsViewProps {
  const collaborators = useQuery({
    queryKey: keys.collaborators,
    queryFn: loadCollaborators,
    retry: false,
    meta: { persist: false },
  });
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const client = productClient();
      const tenantId = await workspaceTenantId();
      const expiresAt = new Date(
        Date.now() + INVITE_TTL_DAYS * 86_400_000,
      ).toISOString();
      const creation = await client.createInvitation(tenantId, {
        idempotencyKey: crypto.randomUUID(),
        email: email.trim(),
        roleId,
        expiresAt,
      });
      setNotice(
        wording.settings.collaborators.invited(
          creation.invitation.email,
          invitationLink(creation.invitationPath),
          creation.delivery === "sent",
        ),
      );
      setEmail("");
      await collaborators.refetch();
    } catch (cause) {
      toast.error(await refusal(cause));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (invitationId: string) => {
    setBusy(true);
    try {
      const client = productClient();
      const tenantId = await workspaceTenantId();
      await client.revokeInvitation(tenantId, invitationId);
      await collaborators.refetch();
    } catch (cause) {
      toast.error(await refusal(cause));
    } finally {
      setBusy(false);
    }
  };

  const invitations = collaborators.data?.invitations ?? [];
  return {
    fault: collaborators.error?.message ?? null,
    notice,
    you: user,
    yourRoles: collaborators.data?.myRoles ?? null,
    roles: collaborators.data?.roles ?? null,
    email,
    onEmailChange: setEmail,
    roleId,
    onRoleChange: setRoleId,
    busy,
    canInvite: email.trim() !== "" && roleId !== "",
    onInvite: () => void create(),
    invitations: invitations.map((invitation) => ({
      id: invitation.id,
      email: invitation.email,
      expires: expiresInLabel(invitation.expiresAt),
    })),
    onRevoke: (invitationId) => void revoke(invitationId),
  };
}
