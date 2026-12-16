import type { ConversationStatus } from "@corbits-builder/schemas/conversation";
import type { PlanView, PlanViewChild } from "@corbits-builder/schemas/plan";
import { wording } from "../../../config.ts";

/** What the room knows that the line may speak of. */
export type RoomStatusFacts = {
  /** A message is on its way to the coordinator. */
  sending: boolean;
  /** The coordinator is mid-turn. */
  thinking: boolean;
  /** The project's plan, as the server reads it. */
  plan: PlanView["steps"];
  /** The project's documents, newest filed last, and whether this viewer opened each version. */
  documents: readonly {
    id: string;
    title: string;
    version: number;
    seen: boolean;
    approved?: boolean;
  }[];
  /** How the project's app stands while the project is open; null while there is none to run. */
  app: "running" | "starting" | "failed" | "stopped" | "not_built" | null;
  /** The box waits on the person: a question, a screen or an approval. */
  asking: boolean;
  /** The project fills the window, so its documents and app are already in reach. */
  projectOpen: boolean;
};

/** What the line's one button does; the model gives each its handler. */
export type RoomStatusAction =
  | { kind: "openDocument"; id: string }
  | { kind: "openApp" }
  | { kind: "tryAgain"; message: string };

export type RoomStatus = {
  state: "working" | "running" | "failed" | "ready";
  label: string;
  action: ({ label: string } & RoomStatusAction) | null;
};

/** Core-native room phase facts derived directly from conversation status and composer state. */
export type RoomPhaseFacts = {
  /** Project lifecycle status ("active" | "archived"). */
  status: string;
  /** Durable conversation status from GET /conversation. */
  conversationStatus: ConversationStatus;
  /** Live assistant delta is streaming over SSE. */
  liveStreaming: boolean;
  /** A message or answer is in flight. */
  sending: boolean;
  /** The last send failed. */
  failed: boolean;
  /** No model provider is connected. */
  providerMissing: boolean;
};

export type RoomPhase = {
  /** The coordinator waits on the person's answer to its question. */
  parked: boolean;
  /** The live reply is actively streaming. */
  streaming: boolean;
  /** The thinking mark shows. */
  thinking: boolean;
  /** A message is on its way. */
  busy: boolean;
  /** Nothing can be written yet. */
  composerWaits: boolean;
  /** The composer takes nothing. */
  composerDisabled: boolean;
};

type Rule = (facts: RoomStatusFacts) => RoomStatus | undefined;

const text = wording.promptBox.status;

const working = (label: string): RoomStatus => ({
  state: "working",
  label,
  action: null,
});

// Stopped work is the person's next step, not an error in front of them, so it reads as one.
const tryAgain = (label: string): RoomStatus => ({
  state: "ready",
  label,
  action: {
    label: text.tryAgain,
    kind: "tryAgain",
    message: text.tryAgainMessage,
  },
});

const children = (plan: PlanView["steps"]): PlanViewChild[] =>
  plan.flatMap((step) => ("steps" in step ? step.steps : [step]));

const opensProject = ({ action }: RoomStatus) =>
  action?.kind === "openDocument" || action?.kind === "openApp";

const isDesignOption = (id: string) =>
  id === "design_option" || id.startsWith("design_option:");

/** The rules, in the order they are checked. */
export const rules: readonly { name: string; rule: Rule }[] = [
  {
    name: "a message is on its way",
    rule: ({ sending }) => (sending ? working(text.sending) : undefined),
  },
  {
    name: "the coordinator is working",
    rule: ({ thinking, projectOpen, documents, plan }) => {
      if (!thinking) return undefined;
      const target = projectOpen ? undefined : activeDocument(documents, plan);
      if (target === undefined) return working(text.thinking);
      return {
        state: "working",
        label: text.thinking,
        action: { label: text.open, kind: "openDocument", id: target.id },
      };
    },
  },
  {
    name: "a step of the plan failed",
    rule: ({ plan }) => {
      const failed = children(plan).find((step) => step.state === "failed");
      return failed === undefined
        ? undefined
        : tryAgain(text.stopped(failed.title));
    },
  },
  {
    name: "a version the person has not opened",
    rule: ({ documents }) => {
      const latest = documents.at(-1);
      if (latest === undefined || latest.seen) return undefined;
      return {
        state: "ready",
        label: text.ready(latest.title, latest.version),
        action: { label: text.open, kind: "openDocument", id: latest.id },
      };
    },
  },
  {
    name: "the app is running",
    rule: ({ app }) =>
      app === "running"
        ? {
            state: "running",
            label: text.appRunning,
            action: { label: text.open, kind: "openApp" },
          }
        : undefined,
  },
  {
    name: "the app did not start",
    rule: ({ app }) =>
      app === "failed"
        ? {
            state: "failed",
            label: text.appFailed,
            action: { label: text.open, kind: "openApp" },
          }
        : undefined,
  },
];

function activeDocument(
  documents: RoomStatusFacts["documents"],
  plan: PlanView["steps"],
): RoomStatusFacts["documents"][number] | undefined {
  const runningMakes = new Set(
    children(plan)
      .filter((step) => step.state === "running")
      .flatMap((step) => step.makes ?? []),
  );
  return (
    documents.findLast(
      (doc) => isDesignOption(doc.id) && doc.approved !== true,
    ) ??
    documents.findLast(
      (doc) => runningMakes.has(doc.id) && doc.approved !== true,
    )
  );
}

/** The line and its button from the first rule that fits; null while none does. */
export function roomStatus(facts: RoomStatusFacts): RoomStatus | null {
  // The box's question is the person's next step; a line above it would pull the eye away.
  if (facts.asking) return null;
  for (const { rule } of rules) {
    const status = rule(facts);
    if (status === undefined) continue;
    // Over the open project, a line pointing into it points at what is already on screen.
    if (facts.projectOpen && opensProject(status)) continue;
    return status;
  }
  return null;
}

export function roomPhase(facts: RoomPhaseFacts): RoomPhase {
  const archived = facts.status === "archived";
  const parked = !archived && facts.conversationStatus === "question";
  const working = !archived && facts.conversationStatus === "working";
  const streaming = working && facts.liveStreaming;
  const busy = facts.sending;
  return {
    parked,
    streaming,
    thinking: !archived && (working || (facts.sending && !facts.failed)),
    busy,
    composerWaits: busy,
    composerDisabled: busy || facts.providerMissing,
  };
}
