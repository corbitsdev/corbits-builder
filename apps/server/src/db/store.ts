import {
  currentProfile,
  StoredModelChoice,
} from "@corbits-builder/schemas/models";
import { SwitchedNotifications } from "@corbits-builder/schemas/notifications";
import type { AppFolderIsolation } from "@corbits-builder/schemas/project";
import { type } from "arktype";
import { readDoc, writeDoc } from "./db.ts";
import { createSerialQueue } from "./serial-queue.ts";

export type Workspace = {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
};
export type Role = "owner" | "admin" | "member";
/** Someone who joined a workspace through an invitation; its creator is its owner through `ownerId`. */
export type Member = {
  tenantId: string;
  userId: string;
  roles: Role[];
  joinedAt: string;
};
export type Invitation = {
  id: string;
  tenantId: string;
  email: string;
  roleId: Role;
  invitedBy: string;
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
  acceptedBy: string | null;
  revokedAt: string | null;
};
export type ProjectRecord = {
  projectId: string;
  tenantId: string;
  title: string;
  /** The title only stands in for a name, which the project does not have yet. */
  unnamed?: true;
  status: "active" | "archived";
  archivedAt?: string | null;
  shippedAt: string | null;
  profile: string | null;
  createdBy?: string;
  versionOf?: { projectId: string; title: string };
  /**
   * A folder of the person's that the project works in, in place of an app folder Builder owns, and
   * how its coder runs its commands: sandboxed unless it says otherwise. Creation sets the folder
   * for good; the person can change the mode.
   */
  appFolder?: { path: string; isolation?: AppFolderIsolation };
  createdAt: string;
  updatedAt: string;
};

export type State = {
  workspaces: Workspace[];
  members: Member[];
  invitations: Invitation[];
  projects: ProjectRecord[];
  /** Per tenant: settings documents the interface saves, keyed by their route. */
  settings: Record<string, Record<string, unknown>>;
};

const KEY = "server";

const ScopeWithModels = type({ models: { value: StoredModelChoice } });
const ScopeWithSwitches = type({
  preferences: { value: { notifications: SwitchedNotifications } },
});

/** The person's roles in a workspace; none when they are not a member. */
export function rolesIn(
  state: State,
  tenantId: string,
  userId: string,
): Role[] {
  const workspace = state.workspaces.find(
    (candidate) => candidate.id === tenantId,
  );
  if (!workspace) return [];
  const joined =
    state.members.find(
      (member) => member.tenantId === tenantId && member.userId === userId,
    )?.roles ?? [];
  return workspace.ownerId === userId
    ? ["owner", ...joined.filter((role) => role !== "owner")]
    : joined;
}

export function invitationState(
  invitation: Invitation,
  now: number,
): "pending" | "activated" | "expired" | "revoked" {
  if (invitation.revokedAt !== null) return "revoked";
  if (invitation.acceptedAt !== null) return "activated";
  return Date.parse(invitation.expiresAt) <= now ? "expired" : "pending";
}

/** Makes the person a member with the invitation's role and marks it accepted. */
export function join(
  state: State,
  invitation: Invitation,
  userId: string,
  at: string = new Date().toISOString(),
) {
  const member = state.members.find(
    (candidate) =>
      candidate.tenantId === invitation.tenantId && candidate.userId === userId,
  );
  if (!member)
    state.members.push({
      tenantId: invitation.tenantId,
      userId,
      roles: [invitation.roleId],
      joinedAt: at,
    });
  else if (!member.roles.includes(invitation.roleId))
    member.roles.push(invitation.roleId);
  invitation.acceptedAt = at;
  invitation.acceptedBy = userId;
}

/** Everything the server keeps that is not a project's own: one SQLite document. */
export class Store {
  private constructor(readonly state: State) {}

  static async open(): Promise<Store> {
    const saved = await readDoc<Partial<State>>(KEY);
    for (const project of saved?.projects ?? [])
      if (project.profile !== null)
        project.profile = currentProfile(project.profile);
    for (const scopes of Object.values(saved?.settings ?? {}))
      for (const name of Object.keys(scopes)) {
        for (const older of [ScopeWithModels, ScopeWithSwitches]) {
          const migrated = older(scopes[name]);
          if (!(migrated instanceof type.errors)) scopes[name] = migrated;
        }
      }
    return new Store({
      workspaces: saved?.workspaces ?? [],
      members: saved?.members ?? [],
      invitations: saved?.invitations ?? [],
      projects: saved?.projects ?? [],
      settings: saved?.settings ?? {},
    });
  }

  private readonly enqueue = createSerialQueue();
  private readonly listeners = new Set<() => void>();

  /** Calls the listener after every save that succeeded. */
  subscribe(listener: () => void): void {
    this.listeners.add(listener);
  }

  private saved() {
    for (const listener of this.listeners) listener();
  }

  /** Saves after a change. Writes are queued so two never interleave. */
  save(): Promise<void> {
    return this.enqueue(async () => {
      await writeDoc(KEY, this.state);
      this.saved();
    });
  }

  /** Persists a staged mutation before applying it in memory so a failed write never grants access. */
  saveState(mutate: (state: State) => void): Promise<void> {
    return this.enqueue(async () => {
      const draft = structuredClone(this.state);
      mutate(draft);
      await writeDoc(KEY, draft);
      mutate(this.state);
      this.saved();
    });
  }
}
