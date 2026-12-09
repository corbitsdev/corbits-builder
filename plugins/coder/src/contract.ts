import manifest from "../package.json";

// A later change starts a new coder on the saved code, so its assignment says so after the documents.
export const APP_CHANGE_NOTE =
  "The project's code is already built: your workspace holds it as last saved. This is a change to it, not a new build.\n\n";

// The filed documents a coder works from, read-only in its workspace when the project has them.
export const CODER_INPUTS = [
  "problem_brief",
  "constraints",
  "approaches",
  "product_requirements",
  "build_plan",
] as const;

// A coder started from the person's words alone: a change to an imported project that has filed no
// documents. A first build always has documents, as its manifest requires.
export const NO_DOCUMENTS_NOTE =
  "The project has no documents filed yet: the instruction below is your whole assignment. Build or change only what it asks; where it leaves something open, choose what suits the project best and say what you chose in your reply. Write ACCEPTANCE.md from what the instruction asks.\n\n";

// What a first build can start from, by name, as the manifest declares each.
export const STARTERS = manifest.builder.appStarters;

// Live map generated into .inputs/workspace-map.md on every non-empty workspace warm, named in the
// assignment so the coder opens it before scanning the workspace.
export const WORKSPACE_MAP_BULLET =
  "- .inputs/workspace-map.md: workspace files, package scripts and dependencies, and CSS :root and .dark tokens (when present)";

export const WORKSPACE_MAP_NOTE =
  "When present, .inputs/workspace-map.md is a read-only map of workspace files, package scripts and dependencies, and CSS :root and .dark tokens: read it before scanning the workspace.\n\n";

type StarterName = keyof typeof STARTERS;

const isStarterName = (name: unknown): name is StarterName =>
  typeof name === "string" && Object.hasOwn(STARTERS, name);

export const STARTER_NAMES = Object.keys(STARTERS).filter(isStarterName);

// The iOS coder builds on a Mac from the iOS starter; the coder's build offers every other starter.
export const IOS_STARTER = "ios-app";
export const BUILD_STARTER_NAMES = STARTER_NAMES.filter(
  (name) => name !== IOS_STARTER,
);
