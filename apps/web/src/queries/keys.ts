export const keys = {
  workspaceTenant: ["workspaceTenant"] as const,
  /** Whether the person may change the open workspace. */
  workspaceChange: ["workspaceChange"] as const,
  acceptedMaterials: {
    all: ["acceptedMaterials"] as const,
    of: (projectId: string) => ["acceptedMaterials", projectId] as const,
  },
  acceptance: {
    all: ["acceptance"] as const,
    of: (projectId: string) => ["acceptance", projectId] as const,
  },
  userManual: {
    all: ["userManual"] as const,
    of: (projectId: string) => ["userManual", projectId] as const,
  },
  /** Project values the room reads for itself. */
  projectValues: {
    /** How the project's program starts, which says whether it serves a web app to preview. */
    run: (projectId: string) => ["projectValues", projectId, "run"] as const,
  },
  liveApp: {
    all: ["liveApp"] as const,
    of: (projectId: string) => ["liveApp", projectId] as const,
    presence: (projectId: string) =>
      ["liveApp", projectId, "presence"] as const,
  },
  tenant: {
    all: ["tenant"] as const,
    of: (id: string) => ["tenant", id] as const,
  },
  projects: ["projects"] as const,
  /** The server's diagnostics as one opening of the feedback form read them. */
  diagnostics: (projectId: string | null, openedAt: string) =>
    ["diagnostics", projectId, openedAt] as const,
  /** Core-native project conversation: messages, questions, pending document approval, status. */
  conversation: {
    all: ["conversation"] as const,
    of: (projectId: string) => ["conversation", projectId] as const,
  },
  /** Project plan steps and screens. */
  plan: {
    all: ["plan"] as const,
    of: (projectId: string) => ["plan", projectId] as const,
  },
  /** Filed artifacts list for one project. */
  artifacts: {
    all: ["artifacts"] as const,
    of: (projectId: string) => ["artifacts", projectId] as const,
  },
  /** Lazily loaded body of one artifact version. */
  artifactBody: {
    of: (
      projectId: string,
      artifactId: string,
      version: number,
      sha256: string,
    ) => ["artifactBody", projectId, artifactId, version, sha256] as const,
  },
  /** A project: its lifecycle status and the tenant its runs live under. */
  project: {
    all: ["project"] as const,
    of: (projectId: string) => ["project", projectId] as const,
  },
  modelCatalog: ["modelCatalog"] as const,
  /** The keys plugins saved in the workspace and its projects, with the plugins that declare them. */
  secrets: ["secrets"] as const,
  /** One subscription login the server is waiting on. */
  modelLogin: (loginId: string) => ["modelLogin", loginId] as const,
  /** The person's versioned model choice field ({ value, version }). */
  modelChoiceField: ["modelChoice", "field"] as const,
  /** How Builder talks, checks in and notifies the person, versioned ({ value, version }). */
  preferences: ["builderPreferences", "field"] as const,
  /** What the server offers, such as folder projects. */
  serverFeatures: ["serverFeatures"] as const,
  /** The person's projects folder and default sandbox mode, versioned ({ value, version }). */
  appFolders: ["appFolders", "field"] as const,
  /** What creating a project would find in a folder; the projects folder's own is under null. */
  appFolderInspection: (path: string | null) =>
    ["appFolderInspection", path] as const,
  /** The workspace's roles, open invitations, and the caller's own membership. */
  collaborators: ["collaborators"] as const,
  /** The workspace's plugin settings, with what each installed plugin declares. */
  pluginSettings: ["pluginSettings"] as const,
  invitation: (invitationId: string) => ["invitation", invitationId] as const,
  exportSections: (projectId: string) => ["exportSections", projectId] as const,
} as const;
