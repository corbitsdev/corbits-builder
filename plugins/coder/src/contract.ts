import plugin from "../plugin.ts";

// A later change starts a new coder on the code as it is, so its assignment says so after the documents.
export const APP_CHANGE_NOTE =
  "The project's code is already built: your workspace holds it, and this work changes it.\n\n";

// The filed documents a coder works from, read-only in its workspace when the project has them.
export const CODER_INPUTS = [
  "problem_brief",
  "approaches",
  "product_requirements",
  "build_plan",
] as const;

// A coder started from the person's words alone: a bare build or a change to an imported project
// that has filed no documents.
export const NO_DOCUMENTS_NOTE =
  "The project has no documents: the instruction below is the whole assignment.\n\n";

// What a first build can start from, by name, as the manifest declares each.
export const STARTERS = plugin.appStarters;

// Live map generated into .inputs/workspace-map.md on every non-empty workspace warm, named in the
// assignment so the coder opens it before scanning the workspace.
const WORKSPACE_MAP =
  ".inputs/workspace-map.md: the guides to read first, how to treat git, workspace files, package scripts and dependencies, and CSS :root and .dark tokens (when present)";

export const WORKSPACE_MAP_BULLET = `- ${WORKSPACE_MAP}`;

export const WORKSPACE_MAP_NOTE = `${WORKSPACE_MAP}\n\n`;

type StarterName = keyof typeof STARTERS;

const isStarterName = (name: unknown): name is StarterName =>
  typeof name === "string" && Object.hasOwn(STARTERS, name);

export const STARTER_NAMES = Object.keys(STARTERS).filter(isStarterName);
