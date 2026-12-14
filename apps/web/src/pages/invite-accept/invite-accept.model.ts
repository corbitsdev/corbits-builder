import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { Invitation } from "@corbits-builder/schemas/invitation";
import { productClient } from "../../api/transport.ts";
import { readableFailure } from "../../api/artifacts.ts";
import { getServerSession, type ServerUser } from "../../api/auth.ts";
import { navigate } from "../../lib/routes.ts";
import type { InvitationAcceptViewProps } from "./invite-accept.types.ts";

export type InvitationAcceptProps = { invitationId: string };

async function readRoleName(
  tenantId: string,
  roleId: string,
): Promise<string | null> {
  try {
    const roles = await productClient().tenantRoles(tenantId);
    return roles.data.find((role) => role.id === roleId)?.name ?? null;
  } catch {
    // The role name is a courtesy the invitee may not be allowed to read;
    // accepting the invitation does not depend on it.
    return null;
  }
}

export function useInvitationAccept({
  invitationId,
}: InvitationAcceptProps): InvitationAcceptViewProps {
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [roleName, setRoleName] = useState<string | null>(null);
  const [user, setUser] = useState<ServerUser | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [record, session] = await Promise.all([
          productClient().invitation(invitationId),
          getServerSession(),
        ]);
        if (cancelled) return;
        setInvitation(record);
        setUser(session?.user ?? null);
        const name = await readRoleName(record.tenantId, record.roleId);
        if (!cancelled) setRoleName(name);
      } catch (cause) {
        const failure = await readableFailure(cause);
        if (!cancelled)
          setFailed(
            failure instanceof Error ? failure.message : String(failure),
          );
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [invitationId]);

  const accept = async () => {
    setBusy(true);
    try {
      const result = await productClient().acceptInvitation(invitationId);
      setAccepted(result);
    } catch (cause) {
      const failure = await readableFailure(cause);
      toast.error(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };

  const shown = (): InvitationAcceptViewProps["invitation"] => {
    if (accepted !== null) return { status: "accepted", role: roleName };
    if (failed !== null) return { status: "unreadable", reason: failed };
    if (invitation === null) return { status: "opening" };
    return {
      status: "invited",
      invitedBy: invitation.invitedBy,
      workspace: invitation.tenantId,
      role: roleName ?? invitation.roleId,
      email: invitation.email,
      state: invitation.state,
    };
  };

  return {
    invitation: shown(),
    signedIn: user !== null,
    accepting: busy,
    onAccept: () => void accept(),
    onSignIn: () => navigate("/auth"),
    onOpenProjects: () => navigate("/"),
  };
}
