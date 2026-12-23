import { isDeclined } from "@corbits-builder/plan";
import type { PlanView, PlanViewChild } from "@corbits-builder/schemas/plan";
import type { LiveApp } from "@corbits-builder/schemas/artifact";
import type { ApprovedRemovalStep } from "@corbits-builder/schemas/project";
import { wording } from "../../../config.ts";
import type { PaneDocument } from "../pane/pane-documents.ts";
import { LIVE_TAB } from "../tab-follow.ts";

/**
 * One of the project's files, named for what it is. Only a row that groups others holds any: an
 * uploaded folder its files, or the designs where there are many.
 */
export type SidebarFile = {
  id: string;
  name: string;
  /** The tab the row opens; null for a folder, which only holds its files. */
  opens: string | null;
  files: readonly SidebarFile[];
};

export type OutlineStepState =
  | "to_do"
  | "running"
  | "needs_you"
  | "done"
  | "failed"
  | "declined";

export type OutlineStep = {
  id: string;
  name: string;
  state: OutlineStepState;
  /** Builder asks before it starts the step; null once that can no longer change. */
  askFirst: boolean | null;
  /** The person declined the step; null where it cannot be declined. */
  declined: boolean | null;
};

/** One step of the plan. A step that makes nothing is a row as much as one that makes something. */
export type OutlineRow = {
  id: string;
  name: string;
  state: OutlineStepState;
  /** The tab of what it made, once the project has it; null while there is nothing to show. */
  opens: string | null;
  /** When the step started, so a running one can say how long it has run; null before it has. */
  startedAt: string | null;
  /** The run's last activity, or why it failed, in one plain line; null while it has said none. */
  summary: string | null;
  /** The step it is, whose settings its menu changes. */
  steps: OutlineStep[];
  /** What a click on it opens wherever it stands; absent, it opens what it made while it waits. */
  onOpen?: () => void;
};

export type OutlineAppState =
  | "not_built"
  | "starting"
  | "running"
  | "stopped"
  | "failed";

/** The steps of the project's started removal, and what a click on one opens. */
export type RemovalPlan = {
  steps: readonly ApprovedRemovalStep[];
  onOpen: () => void;
};

export type OutlineInput = {
  plan: PlanView["steps"];
  /** What the project view can open, each by the kind its tab is named for. */
  documents: readonly { id: string }[];
  app: {
    /** The project has an app the pane can show, built or being built. */
    shown: boolean;
    /** How the server says it runs; undefined until it has said. */
    state: LiveApp["state"] | undefined;
  };
  removal?: RemovalPlan | undefined;
};

export type Outline = {
  plan: OutlineRow[];
  app: OutlineAppState;
};

function stepState(step: PlanViewChild): OutlineStepState {
  // Finished without being done means it will not happen.
  if (step.declined !== undefined || (step.finished && step.state !== "done"))
    return "declined";
  switch (step.state) {
    case "done":
    case "failed":
    case "running":
    case "needs_you":
      return step.state;
    default:
      return "to_do";
  }
}

/** A step: where it stands, and which of its settings the person can still change. */
export function outlineStep(step: PlanViewChild): OutlineStep {
  const declined = isDeclined(step);
  const mayAsk =
    !declined &&
    step.cancelled === undefined &&
    (step.state === "waiting" ||
      step.state === "not_started" ||
      step.state === "needs_you");
  const mayDecline =
    declined ||
    (step.optional === true && !step.finished && step.state !== "running");
  return {
    id: step.id,
    name: step.title,
    state: stepState(step),
    askFirst: mayAsk ? step.askFirst : null,
    declined: mayDecline ? declined : null,
  };
}

/**
 * The plan's steps as the coordinator saved them, in its order, each a row of its own: a ready-made
 * plan's group adds its steps and no row for itself, since the steps say what is happening. A group
 * or a step outside one is listed until the server marks it finished, so the plan clears as its work
 * ends. A step links to the first thing it makes that the
 * project has: the app once it can be shown, or a document the project view can open.
 */
export function outlinePlan(
  plan: PlanView["steps"],
  documents: OutlineInput["documents"] = [],
  appShown = false,
): OutlineRow[] {
  const filed = new Set(documents.map((item) => item.id));
  const stepRow = (step: PlanViewChild): OutlineRow => {
    const made = step.makes ?? [];
    const has = (kind: string) => (kind === "app" ? appShown : filed.has(kind));
    const makes = made.find(has) ?? null;
    return {
      id: step.id,
      name: step.title,
      state: stepState(step),
      opens: makes === null ? null : makes === "app" ? LIVE_TAB : makes,
      startedAt: step.startedAt ?? null,
      summary: step.summary ?? null,
      steps: [outlineStep(step)],
    };
  };
  return plan
    .filter((entry) => !entry.finished)
    .flatMap((entry) =>
      "steps" in entry ? entry.steps.map(stepRow) : [stepRow(entry)],
    );
}

/** A started removal's steps, which are read with the project and are never part of its saved plan. */
const removalRows = ({ steps, onOpen }: RemovalPlan) =>
  steps.map(({ key, title, statement, state, startedAt }): OutlineRow => ({
    id: key,
    name: title,
    state,
    opens: null,
    startedAt: startedAt ?? null,
    summary: statement,
    steps: [],
    onOpen,
  }));

/**
 * How the app stands: not built while the project has none to show; starting while the server has not
 * said, since keeping the project open starts it; else as the server says.
 */
export function outlineApp(app: OutlineInput["app"]): OutlineAppState {
  if (!app.shown) return "not_built";
  return app.state ?? "starting";
}

export function projectOutline(input: OutlineInput): Outline {
  return {
    plan: [
      ...outlinePlan(input.plan, input.documents, input.app.shown),
      ...(input.removal === undefined ? [] : removalRows(input.removal)),
    ],
    app: outlineApp(input.app),
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strips a redundant leading `<Project Title> — ` / `<Project Title>: ` prefix from a file title
 * when it repeats the active project name.
 */
export function stripProjectTitlePrefix(
  title: string,
  projectTitle?: string,
): string {
  const prefix = projectTitle?.trim();
  if (prefix === undefined || prefix.length === 0) return title;
  const pattern = new RegExp(
    `^${escapeRegExp(prefix)}(?:\\s*[—–\\-|/]\\s+|\\s*:\\s+)(.+)$`,
    "i",
  );
  const match = pattern.exec(title.trim());
  const remainder = match?.[1]?.trim();
  if (remainder === undefined || remainder.length === 0) return title;
  return remainder;
}

function sidebarFileName(
  document: PaneDocument,
  projectTitle?: string,
): string {
  const deliverableLabel = wording.deliverableFileLabels[document.id];
  if (deliverableLabel !== undefined) return deliverableLabel;
  return stripProjectTitlePrefix(document.title, projectTitle);
}

/** The filed documents as Files rows, one for each pane. */
export function fileRows(
  documents: readonly PaneDocument[],
  projectTitle?: string,
): SidebarFile[] {
  return documents.map((document) => ({
    id: document.id,
    name: sidebarFileName(document, projectTitle),
    opens: document.id,
    files: [],
  }));
}
