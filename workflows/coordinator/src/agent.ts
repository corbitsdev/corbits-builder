import { COORDINATOR_PROMPT } from "./prompt.ts";

/**
 * The coordinator as data: what the worker builds its director from. The worker supplies what the
 * project binds at run time (the model, budgets, limits, wording); this says what the coordinator
 * is.
 */
export type CoordinatorDescription = {
  readonly role: "coordinator";
  readonly prompt: string;
  /** The logical inference source; the worker binds the project's model to it per call. */
  readonly source: "coordinator";
  /** The host tools it is given, in this order. They are fixed: new work is a plugin action. */
  readonly tools: readonly string[];
  /** It takes every message of the project's conversation, not one assignment. */
  readonly conversation: "open";
  /** A model failure becomes a reply to the person, and the conversation stays usable. */
  readonly onFailure: "reply";
  /** Its execute calls start specialists as its children. */
  readonly delegates: true;
};

export const coordinator: CoordinatorDescription = {
  role: "coordinator",
  prompt: COORDINATOR_PROMPT,
  source: "coordinator",
  tools: [
    "discover",
    "execute",
    "runs",
    "plan",
    "question",
    "read_artifact",
    "read_file",
  ],
  conversation: "open",
  onFailure: "reply",
  delegates: true,
};
