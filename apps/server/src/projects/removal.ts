import { createHash } from "node:crypto";
import type { Json, RemovalBlocker } from "@corbits-builder/plugin";
import type { ResolvedPluginSettings } from "@corbits-builder/schemas/plugin-settings";
import type {
  ApprovedRemovalStep,
  ProjectRemoval,
  ProjectRemovalBlocker,
} from "@corbits-builder/schemas/project";
import {
  isDirectorPlugin,
  type Catalog,
  type InstalledDirectorPlugin,
} from "../plugins/catalog.ts";
import { recordedRead } from "../plugins/recorded-read.ts";
import type { Change, ProjectData, Question } from "./project-types.ts";
import type { SessionContext } from "./shared.ts";
import { WORDING } from "./wording.ts";

type Settings = ResolvedPluginSettings | undefined;
type ActionName = { plugin: string; action: string };

/** A project as its removal is judged: what is recorded, and what is under way in an open session. */
export type RemovalProject = {
  catalog: Catalog;
  data: ProjectData;
  /** Only the open ones. */
  questions: readonly Question[];
  /** Whether a session has the project open; without one nothing is under way. */
  open: boolean;
};

export const removalInSession = ({
  catalog,
  project,
}: Pick<SessionContext, "catalog" | "project">): RemovalProject => ({
  catalog,
  data: project.data,
  questions: project.openQuestions(),
  open: true,
});

type PluginCheck = {
  plugin: string;
  /** False when the check threw, so what it would have said is not known. */
  returned: boolean;
  blockers: ProjectRemovalBlocker[];
};

const pluginChecks = (
  catalog: Catalog,
  data: ProjectData,
  settings: Settings,
): PluginCheck[] =>
  catalog.plugins
    .filter(isDirectorPlugin)
    .map((installed) => checkOf(catalog, installed, data, settings));

/**
 * What every installed plugin says must be dealt with before the project is deleted. A plugin that
 * is turned off is asked too, since what it made is still there.
 */
export const removalBlockers = (
  catalog: Catalog,
  data: ProjectData,
  settings: Settings,
): ProjectRemovalBlocker[] =>
  pluginChecks(catalog, data, settings).flatMap(({ blockers }) => blockers);

function checkOf(
  catalog: Catalog,
  { builder, label, removal }: InstalledDirectorPlugin,
  data: ProjectData,
  settings: Settings,
): PluginCheck {
  const plugin = builder.handle;
  const keyed = (blockers: readonly RemovalBlocker[]) =>
    blockers.map((blocker) => ({
      plugin,
      key: keyOf(plugin, blocker),
      ...blocker,
    }));
  if (removal === undefined) return { plugin, returned: true, blockers: [] };
  try {
    const read = recordedRead(catalog, data, settings, plugin);
    const checked = removal.preRemovalCheck(read);
    return {
      plugin,
      returned: true,
      blockers: checked.safe ? [] : keyed(checked.blockers),
    };
  } catch (cause) {
    reportFailure(plugin, "check", cause);
    return {
      plugin,
      returned: false,
      blockers: keyed([{ statement: WORDING.removalUnchecked(label) }]),
    };
  }
}

const reportFailure = (plugin: string, what: string, cause: unknown) =>
  process.stderr.write(
    `removal ${what} of ${plugin} failed: ${String(cause)}\n`,
  );

// What the person is shown decides the key, so accepting a blocker covers only what they read.
const keyOf = (
  plugin: string,
  { statement, preRemovalAction: action }: RemovalBlocker,
) =>
  createHash("sha256")
    .update(JSON.stringify([plugin, statement, action?.plugin, action?.action]))
    .digest("hex");

/** The action that clears a blocker, as a command names it: its title is only for the person. */
export const actionOf = ({
  preRemovalAction: named,
}: ProjectRemovalBlocker): ActionName | undefined =>
  named && { plugin: named.plugin, action: named.action };

const sameAction = (
  one: ActionName | undefined,
  other: ActionName | undefined,
) =>
  one !== undefined &&
  one.plugin === other?.plugin &&
  one.action === other.action;

/** Whether these blockers are the ones with exactly these keys. */
export const areShown = (
  blockers: readonly ProjectRemovalBlocker[],
  keys: readonly string[],
) =>
  blockers.length === keys.length &&
  blockers.every(({ key }) => keys.includes(key));

// A blocker whose text changed while its action stayed, such as a new price, is not done.
const isDone = (
  blocker: ProjectRemovalBlocker,
  checks: readonly PluginCheck[],
) =>
  checks.some(
    ({ plugin, returned }) => plugin === blocker.plugin && returned,
  ) &&
  !checks
    .flatMap(({ blockers }) => blockers)
    .some(
      (each) =>
        each.key === blocker.key ||
        sameAction(each.preRemovalAction, blocker.preRemovalAction),
    );

const runningNow = (action: ActionName, { runs }: ProjectData) =>
  runs.find((run) => run.status === "running" && sameAction(action, run));

// The answer to a sign-in runs the action that needed it again, so the question names that action.
const waitsForSignIn = (action: ActionName, questions: readonly Question[]) =>
  questions.some(
    ({ resume }) =>
      resume?.mode === "rerun" &&
      resume.call["plugin"] === action.plugin &&
      resume.call["action"] === action.action,
  );

/** Which of a started removal's actions is under way, and whether it runs or waits for a sign-in. */
function underWay({
  data,
  questions,
  open,
}: Omit<RemovalProject, "catalog">):
  | { action: ActionName; signIn: boolean }
  | undefined {
  if (!open) return undefined;
  for (const blocker of data.removal?.blockers ?? []) {
    const action = actionOf(blocker);
    if (action === undefined) continue;
    if (runningNow(action, data)) return { action, signIn: false };
    if (waitsForSignIn(action, questions)) return { action, signIn: true };
  }
  return undefined;
}

/** Whether a started removal still has work to do or to wait for. */
export const isRemoving = (project: Omit<RemovalProject, "catalog">) =>
  project.open &&
  project.data.removal !== undefined &&
  (project.data.removal.outcome === null || underWay(project) !== undefined);

/** The steps of a started removal that Builder does, and where each stands. */
function approvedSteps(
  { data, questions, open }: RemovalProject,
  checks: readonly PluginCheck[],
): ApprovedRemovalStep[] {
  const { blockers = [], attempted = [], outcome } = data.removal ?? {};
  return blockers.flatMap((blocker): ApprovedRemovalStep[] => {
    const { key, statement, preRemovalAction: action } = blocker;
    if (action === undefined) return [];
    const step = { key, title: action.title, statement };
    const run = open ? runningNow(action, data) : undefined;
    if (run !== undefined)
      return [{ ...step, state: "running", startedAt: run.startedAt }];
    if (open && waitsForSignIn(action, questions))
      return [{ ...step, state: "needs_you" }];
    if (isDone(blocker, checks)) return [{ ...step, state: "done" }];
    if (!attempted.includes(key)) return [{ ...step, state: "to_do" }];
    // The coordinator starts the agent after it is handed the step and saves what the agent reports
    // after it ends, so until it moves on the step is still at work.
    const latest = open && outcome === null && attempted.at(-1) === key;
    return [{ ...step, state: latest ? "running" : "failed" }];
  });
}

/** Where the project's removal stands, worked out from what is recorded and a fresh check. */
export function removalOf(
  project: RemovalProject,
  settings: Settings,
): ProjectRemoval {
  const { catalog, data } = project;
  const checks = pluginChecks(catalog, data, settings);
  const blockers = checks.flatMap((each) => each.blockers);
  const stored = data.removal;
  if (stored === undefined) return { status: "none", blockers, approved: [] };
  return {
    status: isRemoving(project)
      ? "removing"
      : blockers.length === 0
        ? "ready"
        : "blocked",
    startedAt: stored.startedAt,
    blockers,
    approved: approvedSteps(project, checks),
  };
}

/** What a started removal has left to run: what is under way now, else the actions not handed out yet. */
export function removalActionsLeft(
  project: RemovalProject,
  settings: Settings,
): {
  underWay?: { action: ActionName; signIn: boolean };
  left: { key: string; action: ActionName }[];
} {
  const now = underWay(project);
  if (now !== undefined) return { underWay: now, left: [] };
  const { catalog, data } = project;
  const checks = pluginChecks(catalog, data, settings);
  const { blockers = [], attempted = [] } = data.removal ?? {};
  return {
    left: blockers.flatMap((blocker) => {
      const { key } = blocker;
      const action = actionOf(blocker);
      return action === undefined ||
        attempted.includes(key) ||
        isDone(blocker, checks)
        ? []
        : [{ key, action }];
    }),
  };
}

/** The last check's outcome, when it is not the one already recorded. */
export function removalCheck(
  session: SessionContext,
): Extract<Change, { type: "removal.checked" }> | undefined {
  const { project } = session;
  const stored = project.data.removal;
  if (
    stored === undefined ||
    session.isClosed ||
    session.isStopping ||
    project.working() ||
    session.working().length > 0 ||
    underWay(removalInSession(session)) !== undefined
  )
    return undefined;
  const remaining = removalBlockers(
    session.catalog,
    project.data,
    session.options.access.pluginSettings(),
  ).map(({ key }) => key);
  const outcome = remaining.length === 0 ? "ready" : "blocked";
  return outcome === stored.outcome
    ? undefined
    : { type: "removal.checked", outcome, remaining };
}

/** The plugins whose actions this removal runs, which are the ones that need an approval. */
const approving = (
  catalog: Catalog,
  blockers: readonly ProjectRemovalBlocker[],
) =>
  catalog.plugins
    .filter(isDirectorPlugin)
    .filter(({ builder }) =>
      blockers.some(
        ({ plugin, preRemovalAction }) =>
          plugin === builder.handle && preRemovalAction !== undefined,
      ),
    );

/**
 * What the approving plugins save so that their actions run, or the label of a plugin whose approval
 * would change what the person was shown.
 */
export function approvedValues(
  catalog: Catalog,
  data: ProjectData,
  settings: Settings,
  blockers: readonly ProjectRemovalBlocker[],
): { values: Record<string, Json> } | { failed: string } {
  const values: Record<string, Json> = {};
  for (const installed of approving(catalog, blockers)) {
    const { approval } = installed.removal ?? {};
    if (approval === undefined) continue;
    const { handle } = installed.builder;
    try {
      const saves = approval.onApprove(
        recordedRead(catalog, data, settings, handle),
      );
      const stray = Object.keys(saves).find(
        (name) => !approval.writes.includes(name),
      );
      if (stray !== undefined) throw new Error(`it does not write ${stray}`);
      const after = checkOf(
        catalog,
        installed,
        { ...data, values: { ...data.values, ...saves } },
        settings,
      );
      const standing = after.blockers.map(({ key }) => key);
      if (
        blockers.some(
          ({ plugin, key }) => plugin === handle && !standing.includes(key),
        )
      )
        throw new Error("it changes what the person was shown");
      Object.assign(values, saves);
    } catch (cause) {
      reportFailure(handle, "approval", cause);
      return { failed: installed.label };
    }
  }
  return { values };
}

/** What the approving plugins of a started removal save to withdraw it. */
export function withdrawnValues(
  { catalog, data }: Pick<RemovalProject, "catalog" | "data">,
  settings: Settings,
): Record<string, Json> {
  return Object.assign(
    {},
    ...approving(catalog, data.removal?.blockers ?? []).map(
      ({ builder, removal }) =>
        removal?.approval?.onCancel(
          recordedRead(catalog, data, settings, builder.handle),
        ) ?? {},
    ),
  ) as Record<string, Json>;
}
