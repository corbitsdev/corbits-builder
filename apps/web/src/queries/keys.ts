/**
 * One key per hub resource. Every query and every invalidation names its
 * data through here, so a key is spelled once and a prefix match
 * (`invalidateQueries({ queryKey: keys.tenant.all })`) reaches every
 * instance of that resource.
 */
export const keys = {
  workspaces: ["workspaces"] as const,
  workspaceTenant: ["workspaceTenant"] as const,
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
    /** The values that select between plugins sharing a handle. */
    selection: (projectId: string) =>
      ["projectValues", projectId, "selection"] as const,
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
  /** Conversation and artifacts for one project room, loaded together. */
  projectActivity: {
    all: ["projectActivity"] as const,
    of: (projectId: string) => ["projectActivity", projectId] as const,
  },
  decidedApprovals: {
    all: ["decidedApprovals"] as const,
    of: (projectId: string) => ["decidedApprovals", projectId] as const,
  },
  openDecisions: {
    all: ["openDecisions"] as const,
    of: (projectId: string) => ["openDecisions", projectId] as const,
  },
  /** The calls one run made, from its saved conversation. */
  runSteps: (tenantId: string, runId: string) =>
    ["runSteps", tenantId, runId] as const,
  projectRunStates: {
    all: ["projectRunStates"] as const,
    of: (projectId: string) => ["projectRunStates", projectId] as const,
  },
  projectRoom: {
    all: ["projectRoom"] as const,
    of: (projectId: string) => ["projectRoom", projectId] as const,
  },
  /** A project tile's cover: the first page of its chosen or first mockup. */
  projectCover: {
    all: ["projectCover"] as const,
    of: (projectId: string) => ["projectCover", projectId] as const,
  },
  /** A project: its lifecycle status and the tenant its runs live under. */
  project: {
    all: ["project"] as const,
    of: (projectId: string) => ["project", projectId] as const,
  },
  modelCatalog: ["modelCatalog"] as const,
  /** The keys plugins saved in the workspace and its projects, with the plugins that declare them. */
  secrets: ["secrets"] as const,
  /** One subscription login the hub is waiting on. */
  modelLogin: (loginId: string) => ["modelLogin", loginId] as const,
  /** The person's versioned model choice field ({ value, version }). */
  modelChoiceField: ["modelChoice", "field"] as const,
  /** The person's own working preferences. */
  preferences: ["preferences"] as const,
  /** The workspace's roles, open invitations, and the caller's own membership. */
  collaborators: ["collaborators"] as const,
  /** The workspace's plugin settings, with what each installed plugin declares. */
  pluginSettings: ["pluginSettings"] as const,
} as const;
