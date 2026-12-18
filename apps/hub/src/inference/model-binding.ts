/**
 * The model a run's call goes to. A source is logical (`coordinator` or `role/<role>`); the project's
 * kept profile says which provider, model and tier the role runs on, and the connection the tenant
 * chain sees for that provider, among those its provider policy allows, supplies the address and
 * key, read at the moment of the call so a renewed token or a changed profile reaches running
 * agents.
 */
import type {
  CredentialMaterial,
  Vault,
} from "@corbits-builder/credential-vault";
import type { ProviderBinding } from "@corbits-builder/inference-providers";
import {
  MODEL_CHOICE_REFUSALS,
  bindingLimits,
  modelProvider,
  providerOfRow,
  tierBinding,
} from "../config/models.ts";
import { assertReaches, callable } from "../credentials/model-providers.ts";
import { isModelKind } from "../credentials/providers.ts";
import type { Database } from "../db/index.ts";
import { RequestError } from "../http/errors.ts";
import { HOST_PRINCIPAL } from "../lib/actor.ts";
import { roleModel, runRole } from "../plugins/catalog.ts";
import { projectModelChoice, projectModels } from "../projects/model-choice.ts";
import { budgetOn, effortsOn } from "./model-limits.ts";

/** The role a logical source names: the coordinator, or a role a plugin declares. */
function sourceRole(sourceId: string) {
  if (sourceId === "coordinator") return runRole("coordinator");
  if (sourceId.startsWith("role/")) return runRole(sourceId.slice(5));
  throw new Error(`model_source_unknown:${sourceId}`);
}

// Every call is retried on 2 s, 8 s and 30 s within five minutes, honouring a Retry-After of up to
// a minute; past that the model is reported unavailable rather than waited on.
const RETRY = {
  backoffMs: [2_000, 8_000, 30_000],
  budgetMs: 5 * 60_000,
  maxRetryAfterMs: 60_000,
} as const;
// A reply cut off or repeating one passage is drawn twice more before the run is told.
const RESAMPLE = { attempts: 2, repetitionRatio: 0.2 } as const;
// The whole call, and how long the model may send nothing while it thinks, unless the provider's
// entry says otherwise.
const TIMEOUTS = { totalMs: 10 * 60_000, inactivityMs: 2 * 60_000 } as const;

function credentialOf(
  material: CredentialMaterial,
  metadata: Record<string, unknown>,
): ProviderBinding["credential"] {
  if (material.kind === "api-key")
    return { type: "api-key", value: material.value };
  if (material.kind === "oauth") {
    const named = metadata["accountId"];
    const accountId =
      material.accountId ?? (typeof named === "string" ? named : undefined);
    return {
      type: "bearer",
      value: material.accessToken,
      ...(accountId === undefined ? {} : { accountId }),
    };
  }
  if (material.kind === "http")
    return { type: "bearer", value: material.token };
  throw new Error(`model_credential_unusable:${material.kind}`);
}

/**
 * HubServices.models: the provider, model, key and limits of one call, with the output cap and
 * temperature of the role's budget on the model and the effort the profile gives it.
 */
export function createModelBinding(deps: { db: Database["db"]; vault: Vault }) {
  return {
    async bind(
      projectId: string,
      principal: string | undefined,
      sourceId: string,
    ): Promise<ProviderBinding> {
      const models = await projectModels(deps.db, projectId);
      const { directory } = models;
      // A run started by the hub has no person, so it takes no person's own choice.
      const choice = await projectModelChoice(
        deps.db,
        models,
        principal ?? HOST_PRINCIPAL,
      );
      const model = roleModel(sourceRole(sourceId));
      const binding = tierBinding(directory, choice, model);
      const entry = modelProvider(directory, binding.provider);
      const limits = bindingLimits(directory, binding.provider, binding.model);
      if (entry === undefined || limits === undefined)
        throw new Error(
          `model_binding_unrunnable:${binding.provider}:${binding.model}`,
        );
      if (!isModelKind(entry.plugin))
        throw new Error(`model_provider_kind_unknown:${entry.plugin}`);
      const row = models.connections.find(
        (each) =>
          callable(directory, each) &&
          models.permitted(each.name) &&
          providerOfRow(directory, each)?.id === entry.id,
      );
      if (row === undefined)
        throw new RequestError(409, "model_provider_missing", {
          message: MODEL_CHOICE_REFUSALS.model_provider_missing,
        });
      let credential: ProviderBinding["credential"] = { type: "none" };
      if (row.credentialId !== null) {
        const stored = await deps.vault.get(row.credentialId);
        if (stored?.status !== "active")
          throw new Error(`model_credential_inactive:${row.id}`);
        assertReaches(stored, row.baseURL);
        credential = credentialOf(
          await deps.vault.material(stored.id),
          stored.metadata,
        );
      }
      const kind = entry.plugin;
      const budget = budgetOn(limits, model.budget);
      return {
        kind,
        baseUrl: row.baseURL,
        model: binding.model,
        credential,
        limits: {
          contextTokens: limits.contextWindow,
          maxOutputTokens: budget.maxOutputTokens,
          ...(limits.promptCache === undefined
            ? {}
            : { promptCache: limits.promptCache }),
        },
        ...(budget.temperature === undefined
          ? {}
          : { temperature: budget.temperature }),
        ...effortsOn(limits, binding.effort),
        timeouts: entry.timeouts
          ? {
              totalMs: entry.timeouts.totalTimeoutMs ?? TIMEOUTS.totalMs,
              inactivityMs:
                entry.timeouts.inactivityTimeoutMs ?? TIMEOUTS.inactivityMs,
            }
          : TIMEOUTS,
        retry: RETRY,
        resample: RESAMPLE,
      };
    },
  };
}
