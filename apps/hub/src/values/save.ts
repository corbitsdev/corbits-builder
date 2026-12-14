import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import type { ArtifactService } from "../artifacts/service.ts";
import type { Actor } from "../lib/actor.ts";
import type { ProjectRuns } from "../projects/project-runs.ts";
import { isSelection, selectionRefusal } from "../plugins/catalog.ts";
import { RequestError } from "../http/errors.ts";
import { projectValueWrites } from "./project-values.ts";

export const undeclaredValue = (
  names: readonly string[],
  declared: Catalog["values"],
) => names.find((name) => !declared.has(name));

/** Merges values into the project's own store, each replacing the one of its name, once authorized. */
export type MergeValues = (
  projectId: string,
  values: Readonly<Record<string, unknown>>,
) => Promise<void>;

// Where saved values go: the design's styles, through the artifacts, and the project's own store.
export type ValueStores = {
  artifacts: Pick<ArtifactService, "projectState" | "saveStyleTokens">;
  runs: Pick<ProjectRuns, "managesProject">;
  merge: MergeValues;
};

// The one way project values are saved, from the values route or a screen's answer: each name
// one the catalog declares, a value whose home is the design's styles written as a design token
// once a design is filed, the rest stored. Only a person selects which of the plugins sharing a handle the project uses.
export async function saveValues(
  current: Actor,
  projectId: string,
  values: Readonly<Record<string, unknown>>,
  declared: Catalog["values"],
  stores: ValueStores,
) {
  const unknown = undeclaredValue(Object.keys(values), declared);
  if (unknown !== undefined)
    throw new RequestError(400, "unknown_project_value", { key: unknown });
  for (const [name, value] of Object.entries(values)) {
    if (!isSelection(name)) continue;
    if (current.kind !== "person")
      throw new RequestError(403, "plugin_selection_person_only", {
        key: name,
      });
    const refused = selectionRefusal(name, value);
    if (refused !== undefined)
      throw new RequestError(400, "invalid_project_value", {
        key: name,
        issues: [{ path: name, message: refused }],
      });
  }
  const { tokens, stored } = projectValueWrites(
    values,
    await stores.artifacts.projectState(current, projectId),
    declared,
  );
  // The tokens first, so a design that cannot take them refuses before anything is stored.
  if (Object.keys(tokens).length > 0)
    await stores.artifacts.saveStyleTokens(current, projectId, tokens);
  if (Object.keys(stored).length === 0) return;
  if (!(await stores.runs.managesProject(current, projectId)))
    throw new RequestError(403, "forbidden");
  await stores.merge(projectId, stored);
}
