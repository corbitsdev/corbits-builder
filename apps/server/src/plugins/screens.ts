import type { ProjectRead } from "@corbits-builder/plugin";
import { readyPlanGroups } from "@corbits-builder/plan";
import { readyPlanOffers } from "./catalog.ts";
import {
  ownValue,
  type ResolvedPluginSettings,
} from "@corbits-builder/schemas/plugin-settings";
import type {
  AskedScreen,
  ShownScreen,
} from "@corbits-builder/schemas/project";
import type { PlanView } from "@corbits-builder/schemas/plan";
import { hostStatus } from "../projects/plan.ts";
import type { Session } from "../projects/session.ts";

const SOONEST_REREAD_MS = 1000;

function settingLookup(
  settings: ResolvedPluginSettings | undefined,
  plugin: string | undefined,
) {
  const values =
    settings && plugin ? ownValue(settings, plugin)?.values : undefined;
  return (key: string) => (values ? ownValue(values, key) : undefined);
}

function forPlugin(
  read: ProjectRead,
  settings: ResolvedPluginSettings | undefined,
  plugin: string,
): ProjectRead {
  return { ...read, setting: settingLookup(settings, plugin) };
}

/** The project as a plugin's screen and task code read it. */
export function projectRead(
  session: Session,
  steps: PlanView["steps"],
  settings?: ResolvedPluginSettings,
  plugin?: string,
  includePrivate = true,
): ProjectRead {
  const { catalog, project } = session;
  const offers = readyPlanOffers(catalog);
  const plan = steps.flatMap((step) =>
    "steps" in step
      ? step.steps.map((child) => ({ ...child, plan: step.plan }))
      : [{ ...step, plan: undefined }],
  );
  const settledAt = project.settledAt();
  return {
    value: (name) =>
      !includePrivate && session.isPrivateValue(name)
        ? null
        : (project.data.values[name] ?? null),
    setting: settingLookup(settings, plugin),
    facts: session.facts().facts,
    plan: plan.map(
      ({ id, title, plugin, action, plan: group, state, summary }) => ({
        id,
        title,
        plugin,
        action,
        plan: group,
        state,
        summary,
      }),
    ),
    planned: readyPlanGroups(steps).map(({ plan: group, state, finished }) => ({
      plan: group,
      state,
      finished,
    })),
    now: Date.now(),
    coordinator: {
      working: project.busy(),
      ...(settledAt === undefined ? {} : { settledAt }),
    },
    runs: project.data.runs.map(
      ({ plugin, action, status, startedAt, endedAt }) => ({
        plugin,
        action,
        status: hostStatus(status),
        startedAt,
        endedAt,
      }),
    ),
    artifacts: session
      .listed()
      .map(({ artifactId, kind, version, filedAt, approvedVersion }) => ({
        artifactId,
        kind,
        version,
        filedAt,
        ...(approvedVersion === undefined ? {} : { approvedVersion }),
      })),
    asking: session.openScreens(),
    plans: (group) => offers.filter(({ groups }) => groups.includes(group)),
  };
}

function tried<T>(label: string, run: () => T): T | undefined {
  try {
    return run();
  } catch (cause) {
    process.stderr.write(`screen ${label} failed: ${String(cause)}\n`);
    return undefined;
  }
}

export function shownScreens(
  session: Session,
  read: ProjectRead,
  settings?: ResolvedPluginSettings,
): ShownScreen[] {
  return session.catalog.shown.flatMap(
    ({ plugin, action, state, changesAt, status }) => {
      const scoped = forPlugin(read, settings, plugin);
      const drawn = tried(`${plugin}/${action}`, () => state(scoped));
      if (drawn === undefined) return [];
      const shown: ShownScreen = { plugin, action, state: drawn };
      const stands = tried(`${plugin}/${action} status`, () => status?.(drawn));
      if (stands !== undefined) shown.status = stands;
      const changes = tried(`${plugin}/${action} changesAt`, () =>
        changesAt?.(scoped),
      );
      if (changes !== undefined && Number.isFinite(changes))
        shown.changesIn = Math.max(SOONEST_REREAD_MS, changes - read.now);
      return [shown];
    },
  );
}

export function askedScreens(
  session: Session,
  read: ProjectRead,
  settings?: ResolvedPluginSettings,
): AskedScreen[] {
  return session.project.openQuestions().flatMap(({ id, asked }) => {
    if (!("plugin" in asked)) return [];
    const screen = session.catalog.surfaces.find(
      (each) => each.plugin === asked.plugin && each.action === asked.action,
    );
    if (screen?.fromProject === undefined) return [];
    const scoped = forPlugin(read, settings, asked.plugin);
    const data = tried(`${asked.plugin}/${asked.action}`, () =>
      screen.fromProject?.(asked.input, scoped),
    );
    return data === undefined ? [] : [{ questionId: id, data }];
  });
}
