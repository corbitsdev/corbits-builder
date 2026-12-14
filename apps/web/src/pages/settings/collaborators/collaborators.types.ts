export type CollaboratorsViewProps = {
  /** Why the workspace's roles and invitations could not be read. */
  fault: string | null;
  /** The invitation just made: who it is for, their link, and whether an email went out. */
  notice: string | null;
  /** The person signed in; without one the row names them "You". */
  you: { name: string; email: string } | null;
  /** The names of their roles here; null until they are known. */
  yourRoles: readonly string[] | null;
  /** The roles an invitation can grant; null until they are known. */
  roles:
    | readonly { id: string; name: string; description: string | null }[]
    | null;
  /** The invitation being written: who it goes to and the role it grants. */
  email: string;
  onEmailChange: (email: string) => void;
  roleId: string;
  onRoleChange: (roleId: string) => void;
  /** An invitation is being made or revoked; the form and each Revoke wait. */
  busy: boolean;
  /** The invitation has an email and a role, so it can be sent. */
  canInvite: boolean;
  onInvite: () => void;
  /** The invitations nobody has accepted yet. */
  invitations: readonly {
    id: string;
    email: string;
    /** How long the link still works, such as "3 days left". */
    expires: string;
  }[];
  onRevoke: (invitationId: string) => void;
};
