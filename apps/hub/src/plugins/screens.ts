import type { Context } from "hono";
import type { TenantEnv } from "@intx/hub-api";
import { getLogger } from "@intx/log";
import type {
  Fact,
  ProjectRead,
  RunRead,
  PlanStepRead,
} from "@corbits-builder/plugin";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import { readyPlanOffers } from "@corbits-builder/plugin-host/plan";
import type { ProjectRun } from "@corbits-builder/schemas/artifact";
import {
  showsScreen,
  type ConversationQuestion,
} from "@corbits-builder/schemas/conversation";
import type {
  AskedScreen,
  ShownScreen,
} from "@corbits-builder/schemas/project";
import {
  ownValue,
  type ResolvedPluginSettings,
} from "@corbits-builder/schemas/plugin-settings";
import { readyPlanGroups } from "@corbits-builder/plan";
import type { PlanView } from "@corbits-builder/schemas/plan";
import {
  readProjectValues,
  type ProjectState,
} from "../values/project-values.ts";
import { saveValues, type ValueStores } from "../values/save.ts";
import { COORDINATOR_NOT_RUNNING_TEXT } from "../config/answers.ts";
import { ProjectError } from "../projects/errors.ts";

const log = getLogger(["corbits-builder", "hub", "screens"]);

const statusOf = (
  step: {
    id: string;
    title: string;
    plugin: string;
    action: string;
    state: PlanStepRead["state"];
    makes?: PlanStepRead["makes"];
    summary?: string;
  },
  plan: string | undefined,
): PlanStepRead => {
  const read: PlanStepRead = {
    id: step.id,
    title: step.title,
    plugin: step.plugin,
    action: step.action,
    plan,
    state: step.state,
    summary: step.summary,
  };
  if (step.makes !== undefined) read.makes = step.makes;
  return read;
};

const runRead = (run: ProjectRun): RunRead => ({
  plugin: run.plugin,
  action: run.action,
  status: run.status,
  startedAt: run.startedAt,
  endedAt: run.endedAt,
  blocked: run.blocked?.reason,
});

/** What the hub read of the project, as a screen's state and a task read it. */
export type ReadProject = {
  state: ProjectState;
  facts: ReadonlySet<Fact>;
  steps: PlanView["steps"];
  now: number;
  appVersion: string | undefined;
  coordinator: ProjectRead["coordinator"];
  runs: readonly ProjectRun[];
  asking: ProjectRead["asking"];
  // Whether the reader may manage the project, which a private value needs.
  manages: boolean;
  // Each plugin's resolved settings from workspace Settings.
  pluginSettings?: ResolvedPluginSettings | undefined;
};

const settingOf = (
  pluginSettings: ResolvedPluginSettings | undefined,
  plugin: string | undefined,
) => {
  const values =
    pluginSettings !== undefined && plugin !== undefined
      ? ownValue(pluginSettings, plugin)?.values
      : undefined;
  return (key: string): unknown =>
    values === undefined ? undefined : ownValue(values, key);
};

export function projectRead(
  catalog: Catalog,
  read: ReadProject,
  plugin?: string,
): ProjectRead {
  const offers = readyPlanOffers(catalog);
  return {
    value: (name) =>
      readProjectValues([name], read.state, catalog.values, read.manages)[name],
    setting: settingOf(read.pluginSettings, plugin),
    facts: read.facts,
    plan: read.steps.flatMap((step) =>
      "steps" in step
        ? step.steps.map((child) => statusOf(child, step.plan))
        : [statusOf(step, undefined)],
    ),
    planned: readyPlanGroups(read.steps).map(({ plan, state, finished }) => ({
      plan,
      state,
      finished,
    })),
    now: read.now,
    app: { version: read.appVersion },
    coordinator: read.coordinator,
    runs: read.runs.map(runRead),
    asking: read.asking,
    plans: (group) => offers.filter(({ groups }) => groups.includes(group)),
  };
}

// A screen re-read sooner than this would read the project again and again for a clock that has
// barely moved.
const SOONEST_REREAD_MS = 1000;

function projectForPlugin(
  project: ProjectRead,
  pluginSettings: ResolvedPluginSettings | undefined,
  plugin: string,
): ProjectRead {
  if (pluginSettings === undefined) return project;
  return { ...project, setting: settingOf(pluginSettings, plugin) };
}

export const shownScreens = (
  catalog: Catalog,
  project: ProjectRead,
  pluginSettings?: ResolvedPluginSettings,
): ShownScreen[] =>
  catalog.shown.flatMap(({ plugin, action, state, changesAt, entries }) => {
    const scoped = projectForPlugin(project, pluginSettings, plugin);
    // One plugin's failing screen must not cost the person the plan and every other screen, and
    // a failing part of a screen costs only that part.
    const tried = <T>(part: string, run: () => T): T | undefined => {
      try {
        return run();
      } catch (error) {
        log.error(`A screen's ${part} failed`, { plugin, action, error });
        return undefined;
      }
    };
    const drawn = tried("state", () => state(scoped));
    if (drawn === undefined) return [];
    const shown: ShownScreen = {
      plugin,
      action,
      state: drawn,
      entries: entries.flatMap(({ place, status }) => {
        const stands = tried(place, () => status(drawn));
        return stands === undefined ? [] : [{ place, status: stands }];
      }),
    };
    const changes = tried("changesAt", () => changesAt?.(scoped));
    if (changes !== undefined && Number.isFinite(changes))
      shown.changesIn = Math.max(SOONEST_REREAD_MS, changes - project.now);
    return [shown];
  });

/**
 * What the hub prepares for each question's screen that prepares from the project, open or
 * answered. One that fails leaves only its own question unprepared.
 */
export function askedScreens(
  catalog: Catalog,
  project: ProjectRead,
  questions: readonly ConversationQuestion[],
  pluginSettings?: ResolvedPluginSettings,
): AskedScreen[] {
  return questions.flatMap((question) => {
    if (question.status === "closed" || !showsScreen(question)) return [];
    const { plugin, action, input } = question.asked;
    const screen = catalog.screens.find(
      (each) => each.plugin === plugin && each.action === action,
    );
    if (screen?.fromProject === undefined) return [];
    const scoped = projectForPlugin(project, pluginSettings, plugin);
    try {
      const data = screen.fromProject(input, scoped);
      return [{ signalName: question.signalName, data }];
    } catch (error) {
      log.error("A question's screen could not be prepared", {
        plugin,
        action,
        error,
      });
      return [];
    }
  });
}

export async function runTask(
  c: Context<TenantEnv>,
  projectId: string,
  catalog: Catalog,
  ran: {
    task: Catalog["tasks"][number];
    read: ProjectRead;
    input: unknown;
    // How to tell the project's coordinator a note, or undefined while none is running.
    teller: () => Promise<((note: string) => Promise<void>) | undefined>;
  },
  stores: ValueStores,
  nativeFetch?: (request: Request) => Promise<Response>,
) {
  const { name, definition } = ran.task;
  const done = definition.run(ran.read, ran.input);
  const unwritten = done.saves.find(
    (save) => !definition.writes.includes(save.name),
  );
  if (unwritten !== undefined)
    throw new Error(`${name} saves ${unwritten.name}, which it does not write`);
  // A press whose note no coordinator can take would be saved and then go unheard.
  const tell = done.note === undefined ? undefined : await ran.teller();
  if (done.note !== undefined && tell === undefined)
    throw new ProjectError(409, "coordinator_not_running", {
      text: COORDINATOR_NOT_RUNNING_TEXT,
    });
  await saveValues(
    c,
    projectId,
    Object.fromEntries(done.saves.map((save) => [save.name, save.value])),
    catalog.values,
    stores,
    nativeFetch,
  );
  if (done.note !== undefined) await tell?.(done.note);
}
