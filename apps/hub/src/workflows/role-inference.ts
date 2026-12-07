import { type } from "arktype";
import type { OutputBudget } from "@corbits-builder/plugin";
import { Effort, type RoleBinding } from "@corbits-builder/schemas/models";
import {
  bindingLimits,
  EFFORTS,
  modelProvider,
  type ModelDirectory,
  type Timeouts,
} from "../config/models.ts";
import { budgetOn, type ModelLimits } from "../inference/model-limits.ts";

// A provider that sets no limits of its own runs on Interchange's.
const INTERCHANGE_DEFAULTS: Timeouts = {};

export const RoleInference = type({
  "+": "reject",
  source: { "+": "reject", provider: "string > 0", model: "string > 0" },
  contextWindow: "number.integer > 0",
  // Not per-call parameters: Interchange's step selector rejects them, so the director sets them.
  timeouts: {
    "+": "reject",
    "totalTimeoutMs?": "number.integer > 0",
    "inactivityTimeoutMs?": "number.integer > 0",
  },
  parameters: {
    "+": "reject",
    "effort?": Effort,
    maxTokens: "number.integer > 0",
    "temperature?": "number >= 0",
  },
  // The lower effort a checked run's routine turns take; null keeps every turn at the bound effort.
  routineEffort: type.or(Effort, "null"),
  // Whether this provider's adapter supports image blocks inside tool results.
  "toolResultImages?": "boolean",
});
export type RoleInference = typeof RoleInference.infer;

/** The reasoning effort sent on the wire for a model's limits, or undefined when stripped. */
export function sentEffort(
  limits: ModelLimits | undefined,
  effort: Effort,
): Effort | undefined {
  if (limits === undefined) return undefined;
  if (!limits.efforts.includes(effort)) return undefined;
  return effort;
}

/**
 * The model source, its window and the per-call parameters one role's package runs with, by the
 * output budget the role runs with. Resolved on the hub, where a workspace's custom models are known.
 */
export function resolveRoleInference(
  directory: ModelDirectory,
  output: OutputBudget,
  bound: RoleBinding,
): RoleInference {
  const provider = modelProvider(directory, bound.provider);
  const plugin = provider?.plugin;
  if (!plugin) throw new Error(`model_provider_unknown:${bound.provider}`);
  const limits = bindingLimits(directory, bound.provider, bound.model);
  if (!limits)
    throw new Error(`model_limits_required:${bound.provider}:${bound.model}`);
  const budget = budgetOn(limits, output);
  if (budget.maxOutputTokens >= limits.contextWindow)
    throw new Error(
      `model_budget_exceeds_window:${bound.provider}:${bound.model}`,
    );
  const parameters: RoleInference["parameters"] = {
    maxTokens: budget.maxOutputTokens,
  };
  const effort = sentEffort(limits, bound.effort);
  if (effort !== undefined) parameters.effort = effort;
  if (budget.temperature !== undefined)
    parameters.temperature = budget.temperature;
  const toolResultImages =
    (bound.provider === "anthropic" ||
      bound.provider === "openai" ||
      bound.provider === "codex") &&
    (provider.capabilities?.includes("vision-input") ?? false);
  return {
    source: { provider: plugin, model: bound.model },
    contextWindow: limits.contextWindow,
    timeouts: provider.timeouts ?? INTERCHANGE_DEFAULTS,
    parameters,
    routineEffort: effortBelow(limits.efforts, bound.effort),
    toolResultImages,
  };
}

/** The highest effort the model takes below the bound one, when it takes the bound one at all. */
function effortBelow(efforts: readonly Effort[], bound: Effort): Effort | null {
  if (!efforts.includes(bound)) return null;
  let below: Effort | null = null;
  for (const { id } of EFFORTS) {
    if (id === bound) return below;
    if (efforts.includes(id)) below = id;
  }
  return below;
}

// build-packages.ts inlines what the project's profile resolved for this role, so the frozen
// definition carries it; an entry imported directly reads the one its importer set.
export function roleInference(role: string): RoleInference {
  // oxlint-disable-next-line eslint/no-restricted-properties
  const inlined = process.env.BUILDER_ROLE_INFERENCE;
  if (!inlined) throw new Error(`role_inference_required:${role}`);
  return RoleInference.assert(JSON.parse(inlined));
}
