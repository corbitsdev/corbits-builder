import type { Json, ProjectRead } from "./definitions.ts";

/** Recorded project state, built from a stored snapshot, so it needs no open session. */
export type RemovalRead = Pick<
  ProjectRead,
  "value" | "setting" | "facts" | "artifacts" | "runs" | "plans" | "now"
>;

/** Something that must be dealt with before the project is deleted. */
export type RemovalBlocker = {
  /** What will be done, or what remains when Builder cannot act. Shown to the person as is. */
  statement: string;
  /**
   * The director action that clears this blocker, and its title: a few words that name the step in
   * the plan, such as "Take down from Cloudflare". Absent: Builder cannot clear it.
   */
  preRemovalAction?: { plugin: string; action: string; title: string };
};

export type PreRemovalCheck =
  | { safe: true }
  | { safe: false; blockers: readonly [RemovalBlocker, ...RemovalBlocker[]] };

export type Removal = {
  /** Whether the project is safe to remove, from recorded state alone: synchronous and pure. */
  preRemovalCheck(project: RemovalRead): PreRemovalCheck;
  /**
   * The plugin's own values that let its pre-removal actions run: what to save when the person
   * approves the removal, and what to save when they cancel it.
   */
  approval?: {
    /** The values it saves. Agents cannot set them. */
    writes: readonly string[];
    onApprove(project: RemovalRead): Record<string, Json>;
    onCancel(project: RemovalRead): Record<string, Json>;
  };
};

/** A plugin's part in deleting a project, the default export of the module its manifest names as removal. */
export const defineRemoval = (removal: Removal) => removal;

/** Safe when nothing blocks the removal. */
export function preRemovalResult([
  first,
  ...rest
]: readonly RemovalBlocker[]): PreRemovalCheck {
  return first === undefined
    ? { safe: true }
    : { safe: false, blockers: [first, ...rest] };
}
