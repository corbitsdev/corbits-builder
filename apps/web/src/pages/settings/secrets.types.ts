export type SavedSecret = {
  id: string;
  label: string;
  /** The installed plugins that declare it, by title, and the host it may be sent to; null when
   * none does. */
  usedBy: { plugins: readonly string[]; host: string | null } | null;
  /**
   * Whether a new key can be typed in its place. Only a plugin's declaration says how an API key is
   * sent, a server key is connected again instead of retyped, and a sign-in is renewed by signing
   * in again on its plugin's screen.
   */
  replaceable: boolean;
  /**
   * Where the key came from: typed or connected by the person; a sign-in at the provider, which
   * revoking also signs out of there; or a key Builder made for a server a plugin rented, which
   * Builder can no longer reach once the key is revoked.
   */
  kind: "key" | "signedIn" | "provisioned";
  /** The account a sign-in connected, when the provider named one. */
  account: string | null;
  /** A sign-in the provider stopped accepting. */
  signedOut: boolean;
};

/** The secrets saved in one place: the workspace, or one project. */
export type SecretGroup = {
  id: string;
  /** The project's name; null for the workspace's, which every project can use. */
  project: string | null;
  secrets: readonly SavedSecret[];
};

/** The header a secret goes in unless the person names another. */
export const DEFAULT_SECRET_HEADER = "Authorization";

export type UserSecret = {
  id: string;
  name: string;
  description: string;
  allowedHost: string | null;
  headerName: string;
  createdAt: string;
};

export type NewUserSecret = {
  name: string;
  description: string;
  value: string;
  allowedHost: string;
  headerName: string;
};

export type UserSecretsState = {
  loading: boolean;
  fault: string | null;
  items: readonly UserSecret[];
  adding: boolean;
  addError: string | null;
  deletingId: string | null;
  onAdd: (input: NewUserSecret) => Promise<boolean>;
  onClearAddError: () => void;
  onDelete: (id: string) => void;
};

export type SecretsSectionViewProps = {
  userSecrets: UserSecretsState;
  /** Whether the signed-in person may add or delete workspace app secrets. */
  canManage?: boolean | undefined;
  loading: boolean;
  /** Why the secrets could not be read; what an earlier read found stays under it. */
  fault: string | null;
  /** The workspace's group first, then one per project that has a secret. */
  groups: readonly SecretGroup[];
  /** The secret whose replacement or revocation is on its way to the server. */
  pending: string | null;
  /** The secret whose key is being replaced, and why the server refused the last key tried; the
   * host clears it once a new key is saved. */
  replacing: { id: string; refused: string | null } | null;
  /** The person opened or cancelled a replacement. */
  onReplacing: (id: string | null) => void;
  onReplace: (id: string, key: string) => void;
  onRevoke: (id: string) => void;
};
