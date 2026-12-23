import {
  attachedNote,
  EXISTING_CODE_LEAD,
  IMPORTED_PROJECT_LEAD,
} from "@corbits-builder/schemas/conversation";

export const WORDING = {
  noModel:
    "Connect an AI provider to get started — or choose your AI model in Settings → Models.",
  projectMissing: "This project does not exist.",
  removalUnchecked: (plugin: string) =>
    `${plugin} could not check this project.`,
  removalChanged:
    "What must be done before deleting this project has changed, so nothing was deleted.",
  removalNote:
    "The person asked to delete this project and approved what must be done first. Run builder removal next, then the line it prints. When its agent reports, save its document and values first, since only saved values count as done, then ask for the next line, until it prints nothing. Then tell the person in a sentence what was done and what is left; they delete the project themselves.",
  // The removal in the conversation. An action under way is said in its own words.
  removal: {
    started: "Removal started",
    ready: "Ready to delete",
    blocked: (left: number) => `Removal not finished: ${String(left)} left`,
    cancelled: "Removal cancelled",
  },
  removalStarted: "A removal of this project is under way.",
  removalApproval: (plugin: string) =>
    `${plugin} could not approve this removal, so nothing was started.`,
  workRunning: "An agent is working. Stop it, or wait for it to finish.",
  debugBundleDenied:
    "A member of this workspace can read its diagnostics but not pack a debug bundle.",
  archived: "This project is archived. Restore it to work on it.",
  materialNote: attachedNote,
  materialRemoved: (path: string) =>
    `The person took back ${path}. Leave it out of the work from now on.`,
  // The README.md of an approval package zip.
  packageReadme: {
    title: (project: string, title: string, version: number) =>
      `# ${project} — ${title} (v${String(version)})`,
    preparedFor: (name: string, persona: string) =>
      `Prepared for: ${name}${persona === "" ? "" : ` (${persona})`}`,
    audience: (audience: string) => `**Audience:** ${audience}`,
    decision: (decision: string) => `**Decision needed:** ${decision}`,
    contents: "## Package contents",
  },
  imported: IMPORTED_PROJECT_LEAD,
  existingCode: EXISTING_CODE_LEAD,
  roles: {
    owner: "everything, including inviting owners",
    admin: "builds and invites admins and members",
    member: "sees the workspace's projects",
  },
} as const;
