// What a screen's answer does in the project, as the person who answered: the hub's documents,
// values, settings and plan services carry it out.
import { isDeepStrictEqual } from "node:util";
import type { Fact, Shown } from "@corbits-builder/plugin";
import type { ScreenAction } from "@corbits-builder/plugin-host/plugins";
import type { ArtifactService } from "../artifacts/service.ts";
import type { Actor, Caller } from "../lib/actor.ts";
import type { PlanService } from "../plans/service.ts";
import { CATALOG, catalogFor } from "../plugins/catalog.ts";
import { RequestError } from "../http/errors.ts";
import type { createSettingsService } from "../settings/service.ts";
import { readProjectValues } from "../values/project-values.ts";
import {
  saveValues,
  type MergeValues,
  type ValueStores,
} from "../values/save.ts";
import type { ScreenEffects } from "./answer.ts";

const personOf = (caller: Caller): Actor => ({
  kind: "person",
  id: caller.id,
  tenantId: caller.tenantId,
});

export function screenEffects(deps: {
  readonly artifacts: ArtifactService;
  readonly runs: ValueStores["runs"];
  readonly merge: MergeValues;
  readonly plans: PlanService;
  readonly settings: ReturnType<typeof createSettingsService>;
}): ScreenEffects {
  const { artifacts, runs, merge, plans, settings } = deps;
  return {
    async saveValues(caller, projectId, answered) {
      const actor = personOf(caller);
      const held = readProjectValues(
        Object.keys(answered),
        await artifacts.projectState(actor, projectId),
        CATALOG.values,
      );
      await saveValues(
        actor,
        projectId,
        // A json value is a new object in each answer, so only its content shows a change.
        Object.fromEntries(
          Object.entries(answered).filter(
            ([name, value]) => !isDeepStrictEqual(held[name], value),
          ),
        ),
        CATALOG.values,
        { artifacts, runs, merge },
      );
    },
    async approve(
      caller,
      projectId,
      approves: readonly Shown[],
      allowed: readonly Fact[],
    ) {
      await artifacts.approveShown(
        personOf(caller),
        projectId,
        approves,
        allowed,
      );
    },
    async savePreferences(caller, projectId, chosen) {
      const actor = personOf(caller);
      const { preferences } = (
        await settings.read(actor, { kind: "project", projectId })
      ).fields;
      const saved = await settings.save(
        actor,
        { kind: "project", projectId },
        {
          command: "save_settings",
          idempotencyKey: crypto.randomUUID(),
          fields: {
            preferences: {
              value: Object.assign({}, preferences.value, chosen),
              baseVersion: preferences.version,
            },
          },
        },
      );
      if (saved.conflicts.length > 0)
        throw new RequestError(409, "preferences_changed");
    },
    declineStep: (caller, projectId, screen: ScreenAction) =>
      plans.declineAnsweredStep(personOf(caller), projectId, screen),
    settleStep: (caller, projectId, screen) =>
      plans.answerPlanStep(personOf(caller), projectId, screen),
    async cancelSteps(caller, projectId, steps) {
      const actor = personOf(caller);
      await plans.cancelPlanSteps(
        actor,
        projectId,
        steps,
        catalogFor(await artifacts.projectState(actor, projectId)),
      );
    },
  };
}
