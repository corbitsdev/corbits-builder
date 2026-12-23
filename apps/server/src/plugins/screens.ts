import type { ProjectRead } from "@corbits-builder/plugin";
import { readyPlanGroups } from "@corbits-builder/plan";
import { recordedRead, settingLookup } from "./recorded-read.ts";
import type { ResolvedPluginSettings } from "@corbits-builder/schemas/plugin-settings";
import type {
  AskedScreen,
  ShownScreen,
} from "@corbits-builder/schemas/project";
import type { PlanView } from "@corbits-builder/schemas/plan";
import { removalInSession, removalOf } from "../projects/removal.ts";
import type { Session } from "../projects/session.ts";

const SOONEST_REREAD_MS = 1000;
// A removal was started and nothing blocks it now.
const REMOVAL_READY = "removal_ready";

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
  const recorded = recordedRead(catalog, project.data, settings, plugin);
  const plan = steps.flatMap((step) =>
    "steps" in step
      ? step.steps.map((child) => ({ ...child, plan: step.plan }))
      : [{ ...step, plan: undefined }],
  );
  // Read by plugins but declared to none, so no plugin can require it.
  const facts =
    project.data.removal !== undefined &&
    removalOf(removalInSession(session), settings).status === "ready"
      ? new Set([...recorded.facts, REMOVAL_READY])
      : recorded.facts;
  return {
    ...recorded,
    facts,
    value: (name) =>
      !includePrivate && session.isPrivateValue(name)
        ? null
        : recorded.value(name),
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
    coordinator: {
      working: project.working(),
      on: project.activeWorkOrigins(),
    },
    asking: session.openScreens(),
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
