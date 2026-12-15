import { rolesIn, type Store, type Workspace } from "../db/store.ts";

export type AuthUser = {
  id: string;
  name: string;
  email: string;
};

/** Creates a personal workspace on first sign-up without auto-accepting pending invitations. */
export async function ensurePersonalWorkspace(
  store: Store,
  userId: string,
): Promise<Workspace> {
  const existing = store.state.workspaces.find(
    (workspace) => rolesIn(store.state, workspace.id, userId).length > 0,
  );
  if (existing) return existing;
  const workspace: Workspace = {
    id: `ws-${crypto.randomUUID().slice(0, 8)}`,
    name: "Workspace",
    ownerId: userId,
    createdAt: new Date().toISOString(),
  };
  store.state.workspaces.push(workspace);
  await store.save();
  return workspace;
}
