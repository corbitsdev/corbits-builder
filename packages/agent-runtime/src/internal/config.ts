// The JSON every seam reads as `ctx.config`. Core hashes it with the director, so every constant a
// seam decides by lives here rather than in a closure, which the hash would not see.
import { REPORT_BLOCKED_TOOL } from "@corbits-builder/schemas/activity";
import type { AgentDirectorSpec } from "../types.ts";

export type DirectorConfig = Pick<
  AgentDirectorSpec,
  | "role"
  | "source"
  | "prompts"
  | "promptVariant"
  | "brakes"
  | "compaction"
  | "wording"
> & {
  /** The agent carries report_blocked, so brakes may end it and its prompt carries the rule. */
  readonly blocks: boolean;
  readonly finish?: {
    readonly checkBeforeDone: boolean;
    readonly fileBeforeDone: boolean;
    readonly done: readonly string[];
    readonly maxHeldReplies: number;
  };
};

export function configOf(spec: AgentDirectorSpec): DirectorConfig {
  const { finish } = spec;
  return {
    role: spec.role,
    source: spec.source,
    prompts: spec.prompts,
    promptVariant: spec.promptVariant,
    blocks: spec.tools.some((tool) => tool.name === REPORT_BLOCKED_TOOL),
    ...(finish === undefined
      ? {}
      : {
          finish: {
            checkBeforeDone: finish.checkBeforeDone ?? false,
            fileBeforeDone: finish.fileBeforeDone ?? false,
            done: finish.done ?? [],
            maxHeldReplies: finish.maxHeldReplies,
          },
        }),
    brakes: spec.brakes,
    compaction: spec.compaction,
    wording: spec.wording,
  };
}

/** A wording template with its `{name}` placeholders filled; an unknown name is left as written. */
export function fill(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replaceAll(/\{([a-zA-Z]+)\}/g, (whole, name: string) => {
    const value = values[name];
    return value === undefined ? whole : String(value);
  });
}
