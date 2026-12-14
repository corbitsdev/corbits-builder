import { type } from "arktype";
import { PlanWrite } from "@corbits-builder/schemas/plan";
import { planRefusal } from "@corbits-builder/plugin-host/coordinator";
import type { ArtifactService } from "../artifacts/service.ts";
import type { Actor } from "../lib/actor.ts";
import { CATALOG, catalogFor, unfinishedPlans } from "../plugins/catalog.ts";
import { RequestError } from "../http/errors.ts";
import { readProjectValues } from "../values/project-values.ts";
import type { ProjectRuns } from "../projects/project-runs.ts";
import type { PlanService } from "./service.ts";

/** The plan as the coordinator's plan and discover tools write and read it. */
export function createRunPlan(deps: {
  service: Pick<
    PlanService,
    "readPlan" | "savePlan" | "pluginSettings" | "following"
  >;
  artifacts: Pick<ArtifactService, "projectState">;
  runs: Pick<ProjectRuns, "managesProject">;
}) {
  const { service, artifacts, runs } = deps;
  return {
    /**
     * Replaces the project's plan. Every step's plugin and action must be installed and its input
     * must fit that action; what the action requires need not hold yet.
     */
    async save(current: Actor, projectId: string, raw: unknown) {
      const input = PlanWrite(raw);
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_plan", { issues: input });
      const catalog = catalogFor(
        await artifacts.projectState(current, projectId),
      );
      const refused = planRefusal(catalog, input.steps);
      if (refused) throw new RequestError(400, "plan_step_refused", refused);
      return service.savePlan(current, projectId, input.steps, catalog);
    },

    /**
     * What discover reads of the project in one call: its facts, checks, followed plans, plan and
     * every declared value. Discover's text goes to a model, so a private value that is set and
     * that the caller may read is only `true`, which the text shows as set; its content never
     * leaves the hub.
     */
    async discoverContext(current: Actor, projectId: string) {
      const state = await artifacts.projectState(current, projectId);
      const catalog = catalogFor(state);
      // Only a person answers screens, so a run's read has none waiting in it.
      const { recorded, read } = await service.readPlan({
        actor: current,
        projectId,
        catalog,
        asking: [],
      });
      const [following, manages, plugins] = await Promise.all([
        service.following(current, projectId),
        runs.managesProject(current, projectId),
        service.pluginSettings(current, projectId),
      ]);
      return {
        facts: [...recorded.facts],
        personFacts: [...recorded.personFacts],
        asksApprovals: recorded.asksApprovals,
        checks: recorded.checks,
        following: unfinishedPlans(following, recorded.facts),
        steps: read.steps,
        values: Object.fromEntries(
          Object.entries(
            readProjectValues(
              [...catalog.values.keys()],
              state,
              CATALOG.values,
              manages,
            ),
          ).map(([name, value]) => [
            name,
            value !== null && CATALOG.values.get(name)?.private ? true : value,
          ]),
        ),
        plugins,
      };
    },
  };
}
