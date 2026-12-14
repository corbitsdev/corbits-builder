import type { PlanStepStateName, PlanView } from "@corbits-builder/schemas/plan";

const isFinished = (state: PlanStepStateName) =>
  state === "done" || state === "skipped" || state === "cancelled";
import type { WaitingRoom } from "./waiting.ts";
import type { RoomStatusFacts } from "./room-status.ts";

type PlanChild = Exclude<PlanView["steps"][number], { steps: unknown }>;

function step(
  id: string,
  title: string,
  state: PlanChild["state"],
  more: Partial<PlanChild> = {},
): PlanChild {
  return {
    id,
    title,
    plugin: "writer",
    action: "write",
    input: {},
    askFirst: false,
    state,
    finished: isFinished(state),
    kind: "workflow",
    ...more,
  };
}

const fontScreen = {
  plugin: "designer",
  action: "pick-fonts",
  title: "Pick the fonts",
};

const notesScreen = {
  plugin: "tester",
  action: "notes",
  title: "Notes for the tester",
};

/** What waits on the person in each sample project. */
export const waitingRooms = {
  /** A project just started: nothing asked, nothing to approve. */
  quiet: {
    question: null,
    screens: [],
  },
  /** The coordinator asks what people will order. */
  asking: {
    question: { signalName: "orders", screen: null },
    screens: [],
  },
  /** Two asks to approve, the later raised first in the read, and one with no time at all. */
  approving: {
    question: null,
    screens: [],
  },
  /** The person asked to be consulted before the build plan; the build waits behind it. */
  consulting: {
    question: null,
    screens: [],
  },
  /** A step that asked first, given the go-ahead already, or not yet reached, waits on no one. */
  goneAhead: {
    question: null,
    screens: [],
  },
  /** The coordinator asks with the designer's font screen, and the tester shows its notes. */
  screens: {
    question: { signalName: "fonts", screen: fontScreen },
    screens: [notesScreen],
  },
  /** Only a plugin's own screen, with no question open. */
  pluginScreen: {
    question: null,
    screens: [notesScreen],
  },
  /** The words typed would restart the design. */
  restarting: {
    question: null,
    screens: [],
  },
  /** Everything at once, each kind in the order it is read. */
  everything: {
    question: { signalName: "orders", screen: null },
    screens: [notesScreen],
  },
} satisfies Record<string, WaitingRoom>;

const quietFacts: RoomStatusFacts = {
  sending: false,
  thinking: false,
  plan: [],
  documents: [],
  app: null,
  asking: false,
  projectOpen: false,
};

/** What is happening in each sample project, as the status line reads it. */
export const statusRooms = {
  /** Nothing moving, nothing new. */
  quiet: quietFacts,
  /** A message on its way to the coordinator. */
  sending: { ...quietFacts, sending: true, thinking: true },
  /** The coordinator works on its reply, with no specialist at work. */
  thinking: { ...quietFacts, thinking: true },
  /** The writer drafts the brief while the coordinator thinks. */
  writing: {
    ...quietFacts,
    thinking: true,
  },
  /** Two specialists at work at once. */
  writingAndDesigning: {
    ...quietFacts,
  },
  /** The build stopped after the person's last message, and nothing has run since. */
  buildFailed: {
    ...quietFacts,
    documents: [
      { id: "build_plan", title: "Build plan", version: 1, seen: false },
    ],
  },
  /** The build failed before the person wrote again, so they already know. */
  failedBeforeMessage: {
    ...quietFacts,
  },
  /** A step of the plan failed. */
  stepFailed: {
    ...quietFacts,
    plan: [
      step("brief", "Write the problem brief", "done"),
      {
        id: "build",
        title: "Build",
        state: "failed",
        finished: false,
        steps: [step("code", "Build the app", "failed")],
      },
    ],
  },
  /** A new version of the build plan the person has not opened, beside an older one they have. */
  newVersion: {
    ...quietFacts,
    documents: [
      { id: "problem_brief", title: "Problem brief", version: 2, seen: false },
      { id: "build_plan", title: "Build plan", version: 3, seen: false },
      { id: "design", title: "Design", version: 1, seen: true },
    ],
  },
  /** A new version, while the box asks the person to approve it and opens it from there. */
  approving: {
    ...quietFacts,
    documents: [
      { id: "build_plan", title: "Build plan", version: 3, seen: false },
    ],
    asking: true,
  },
  /** A first draft filed while the box still asks the person a question its writer needs. */
  answering: {
    ...quietFacts,
    documents: [
      { id: "requirements", title: "Requirements", version: 1, seen: false },
    ],
    asking: true,
  },
  /** The first build plan, not yet opened. */
  firstVersion: {
    ...quietFacts,
    documents: [
      { id: "build_plan", title: "Build plan", version: 1, seen: false },
    ],
  },
  /** Everything opened, and the app running. */
  appRunning: {
    ...quietFacts,
    documents: [
      { id: "build_plan", title: "Build plan", version: 1, seen: true },
    ],
    app: "running",
  },
  /** The app running, seen from the open project. */
  appRunningOpen: {
    ...quietFacts,
    app: "running",
    projectOpen: true,
  },
  /** The app running while the box asks to publish it. */
  appRunningAsking: { ...quietFacts, app: "running", asking: true },
  /** A specialist at work while the box asks the person something it needs. */
  writingAsking: {
    ...quietFacts,
    asking: true,
  },
  /** The app could not start. */
  appFailed: { ...quietFacts, app: "failed" },
  /** The app is still starting, which says nothing on its own. */
  appStarting: { ...quietFacts, app: "starting" },
} satisfies Record<string, RoomStatusFacts>;
