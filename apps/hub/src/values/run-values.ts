import { type } from "arktype";
import { getLogger } from "@corbits-builder/log";
import { ProjectValuesWrite } from "@corbits-builder/schemas/artifact";
import type { ArtifactService } from "../artifacts/service.ts";
import type { Actor } from "../lib/actor.ts";
import type { ProjectRuns } from "../projects/project-runs.ts";
import { CATALOG, callingAction } from "../plugins/catalog.ts";
import { RequestError } from "../http/errors.ts";
import { logRefusals } from "../projects/errors.ts";
import { projectValueWrites, readProjectValues } from "./project-values.ts";
import type { MergeValues } from "./save.ts";

const log = getLogger(["corbits-builder", "run-values"]);

// Why a run may not save a value, with the names it may save as they are spelled. A specialist
// that wrote stack_language for stack.language resent it until it was stopped as a loop.
function notWritten(name: string, action: string, writes: readonly string[]) {
  const loose = (each: string) => each.toLowerCase().replace(/[^a-z0-9]/g, "");
  const meant = writes.find((each) => loose(each) === loose(name));
  const named = writes.map((each) => `\`${each}\``).join(", ");
  const saves =
    writes.length > 0 ? `It saves only ${named}.` : "It saves no values.";
  return meant === undefined
    ? `is not a value ${action} saves. ${saves}`
    : `is not a value ${action} saves; did you mean \`${meant}\`? ${saves}`;
}

/**
 * The project values a specialist run reads and saves through its tools: only those the plugin
 * action it was started for declares, and none once that action is no longer installed.
 */
export function createRunValues(deps: {
  merge: MergeValues;
  artifacts: Pick<ArtifactService, "projectState">;
  runs: Pick<ProjectRuns, "actionRun">;
}) {
  const { merge, artifacts, runs } = deps;
  // A refused run gets the reason in its answer, and the log records its code, never the values.
  const refusingRun = <T>(
    asked: Record<string, string>,
    answer: () => Promise<T>,
  ) => logRefusals(log, "A run's values were refused: {code}", asked, answer);

  async function installedAction(
    current: Actor,
    projectId: string,
    asked: Record<string, string>,
  ) {
    const { run, action } = await callingAction(
      runs,
      await artifacts.projectState(current, projectId),
      current,
      projectId,
    );
    Object.assign(asked, { plugin: run.plugin, action: run.action });
    if (!action)
      throw new RequestError(403, "run_action_not_installed", {
        hint: `${run.plugin} ${run.action} is not installed, so this run reads and saves no values.`,
      });
    return { run, action };
  }

  return {
    /** Saves values the run learned, each checked against its type; the saved values read back. */
    async save(current: Actor, projectId: string, raw: unknown) {
      const asked: Record<string, string> = { projectId };
      const input = await refusingRun(asked, async () => {
        const input = ProjectValuesWrite(raw);
        if (input instanceof type.errors)
          throw new RequestError(400, "invalid_project_values", {
            issues: input,
          });
        const { run, action } = await installedAction(
          current,
          projectId,
          asked,
        );
        const { writes } = action.builder;
        const refused = Object.keys(input.values).filter(
          (name) => !writes.includes(name),
        );
        if (refused.length > 0)
          throw new RequestError(403, "run_value_not_written", {
            issues: refused.map((name) => ({
              path: name,
              message: notWritten(name, `${run.plugin} ${run.action}`, writes),
            })),
          });
        // Refuses a value its declared type does not take. Every value an action writes is one a
        // plugin declares, kept in the plain store, so the values are stored as they came.
        projectValueWrites(
          input.values,
          await artifacts.projectState(current, projectId),
          CATALOG.values,
        );
        return input;
      });
      // The run's action, read through actionRun, authorized the run's read of the project.
      await merge(projectId, input.values);
      return readProjectValues(
        Object.keys(input.values),
        await artifacts.projectState(current, projectId),
        CATALOG.values,
      );
    },

    /** The named values the run's action reads; one the project has none of yet is null. */
    async read(current: Actor, projectId: string, names: readonly string[]) {
      const asked: Record<string, string> = { projectId };
      await refusingRun(asked, async () => {
        if (names.length === 0)
          throw new RequestError(400, "project_value_keys_required");
        const { run, action } = await installedAction(
          current,
          projectId,
          asked,
        );
        const reads = action.builder.reads ?? [];
        const refused = names.filter((name) => !reads.includes(name));
        if (refused.length > 0)
          throw new RequestError(403, "run_value_not_read", {
            issues: refused.map((name) => ({
              path: name,
              message: `is not a value ${run.plugin} ${run.action} reads`,
            })),
          });
      });
      return readProjectValues(
        names,
        await artifacts.projectState(current, projectId),
        CATALOG.values,
      );
    },
  };
}

export type RunValues = ReturnType<typeof createRunValues>;
