import { type } from "arktype";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import { StartApprovalRound } from "@corbits-builder/schemas/approval-round";
import type { Actor } from "../lib/actor.ts";
import type { createPlanService } from "../plans/service.ts";
import { catalogOf, reviewScreens } from "../plugins/catalog.ts";
import { ProjectError } from "../projects/errors.ts";
import type { ProjectState } from "../values/project-values.ts";

export type ReviewStarts = ReturnType<typeof createReviewStarts>;

// The screen that opens rounds: the one the host supplies reviews to.
const starterOf = (catalog: Catalog) => reviewScreens(catalog).at(0);

/**
 * A round is the work of the screen that starts it, so the foundation's admission rule decides
 * both whether it starts and whether one may be offered.
 */
export function createReviewStarts(
  projectState: (actor: Actor, projectId: string) => Promise<ProjectState>,
  plans: Pick<ReturnType<typeof createPlanService>, "workStanding">,
) {
  return {
    async admit(actor: Actor, projectId: string, input: unknown) {
      const start = StartApprovalRound(input);
      // The start itself refuses input it cannot take.
      if (start instanceof type.errors) return;
      const catalog = await catalogOf(projectState, actor, projectId);
      const starter = starterOf(catalog);
      if (starter === undefined)
        throw new ProjectError(404, "approval_rounds_unavailable");
      const standing = await plans.workStanding(
        actor,
        projectId,
        { plugin: starter.plugin, action: starter.action },
        catalog,
      );
      if (!standing.admitted)
        throw new ProjectError(409, "plugin_turned_off", {
          plugin: starter.plugin,
          hint: standing.hint,
        });
    },

    // Whether the person may start a round now; one who may not manage the project may not.
    async canStart(actor: Actor, projectId: string) {
      const catalog = await catalogOf(projectState, actor, projectId);
      const starter = starterOf(catalog);
      if (starter === undefined) return false;
      try {
        const standing = await plans.workStanding(
          actor,
          projectId,
          { plugin: starter.plugin, action: starter.action },
          catalog,
        );
        return standing.admitted;
      } catch (error) {
        if (error instanceof ProjectError && error.status === 403) return false;
        throw error;
      }
    },
  };
}
