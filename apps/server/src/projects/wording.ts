import { attachedNote } from "@corbits-builder/schemas/conversation";

export const WORDING = {
  noModel:
    "Connect an AI provider to get started — or choose your AI model in Settings → Models.",
  projectMissing: "This project does not exist.",
  archived: "This project is archived. Restore it to work on it.",
  now: {
    working: "Builder is working.",
    question: "Builder asked you something.",
    idle: "Builder is waiting for you.",
  },
  next: {
    question: "Answer Builder's question.",
    openApp: "Open the app.",
    reply: "Tell Builder what you want next.",
  },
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
  imported:
    "I imported this project from a file. Tell me in a few plain sentences what its documents establish and what comes next.",
  roles: {
    owner: "everything, including inviting owners",
    admin: "builds and invites admins and members",
    member: "sees the workspace's projects",
  },
} as const;
