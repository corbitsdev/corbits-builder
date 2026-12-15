import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { productClient } from "../../api/transport.ts";
import { readableFailure } from "../../api/artifacts.ts";
import { getServerSession } from "../../api/auth.ts";
import { navigate } from "../../lib/routes.ts";
import { keys } from "../../queries/keys.ts";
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
  const queryClient = useQueryClient();
  const read = useQuery({
    queryKey: keys.invitation(invitationId),
    queryFn: async () => {
      try {
        const [record, session] = await Promise.all([
          productClient().invitation(invitationId),
          getServerSession(),
        ]);
        const roleName = await readRoleName(record.tenantId, record.roleId);
        return { record, user: session?.user ?? null, roleName };
      } catch (cause) {
        const failure = await readableFailure(cause);
        throw failure instanceof Error ? failure : new Error(String(failure));
      }
    },
    staleTime: 0,
    retry: false,
  });

  const accept = useMutation({
    mutationFn: async () => {
      try {
        return await productClient().acceptInvitation(invitationId);
      } catch (cause) {
        const failure = await readableFailure(cause);
        throw failure instanceof Error ? failure : new Error(String(failure));
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.workspaces });
      void queryClient.invalidateQueries({ queryKey: keys.projects });
      void queryClient.invalidateQueries({
        queryKey: keys.invitation(invitationId),
      });
    },
    onError: (cause) => {
      toast.error(cause.message);
    },
  });

  const shown = (): InvitationAcceptViewProps["invitation"] => {
    if (accept.isSuccess)
      return { status: "accepted", role: read.data?.roleName ?? null };
    if (read.isError && read.data === undefined)
      return {
        status: "unreadable",
        reason:
          read.error instanceof Error ? read.error.message : String(read.error),
      };
    if (read.data === undefined) return { status: "opening" };
    const { record, roleName } = read.data;
    return {
      status: "invited",
      invitedBy: record.invitedBy,
      workspace: record.tenantId,
      role: roleName ?? record.roleId,
      email: record.email,
      state: record.state,
    };
  };

  return {
    invitation: shown(),
    signedIn: read.data?.user !== null && read.data?.user !== undefined,
    accepting: accept.isPending,
    onAccept: () => accept.mutate(),
    onSignIn: () => navigate("/auth"),
    onOpenProjects: () => navigate("/"),
  };
}
