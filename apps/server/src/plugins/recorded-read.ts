import type { RemovalRead } from "@corbits-builder/plugin";
import {
  ownValue,
  type ResolvedPluginSettings,
} from "@corbits-builder/schemas/plugin-settings";
import { hostStatus, listedArtifacts } from "../projects/plan.ts";
import type { ProjectData } from "../projects/project-types.ts";
import { readyPlanOffers, type Catalog } from "./catalog.ts";
import { projectFacts } from "./facts.ts";

export function settingLookup(
  settings: ResolvedPluginSettings | undefined,
  plugin: string | undefined,
) {
  const values =
    settings && plugin ? ownValue(settings, plugin)?.values : undefined;
  return (key: string) => (values ? ownValue(values, key) : undefined);
}

/** What a plugin reads of a project from its stored data alone, private values included. */
export function recordedRead(
  catalog: Catalog,
  data: ProjectData,
  settings?: ResolvedPluginSettings,
  plugin?: string,
): RemovalRead {
  const offers = readyPlanOffers(catalog);
  const artifacts = listedArtifacts(data);
  return {
    value: (name) => data.values[name] ?? null,
    setting: settingLookup(settings, plugin),
    facts: projectFacts({ artifacts }),
    now: Date.now(),
    runs: data.runs.map(({ plugin, action, status, startedAt, endedAt }) => ({
      plugin,
      action,
      status: hostStatus(status),
      startedAt,
      endedAt,
    })),
    artifacts: artifacts.map(
      ({ artifactId, kind, version, filedAt, approvedVersion }) => ({
        artifactId,
        kind,
        version,
        filedAt,
        ...(approvedVersion === undefined ? {} : { approvedVersion }),
      }),
    ),
    plans: (group) => offers.filter(({ groups }) => groups.includes(group)),
  };
}
