import type { WorkOrigin } from "@corbits-builder/plugin";
import { QuestionAnswer } from "@corbits-builder/schemas/conversation";
import {
  defineModule,
  type ModuleEventOf,
  type RunState,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import {
  ArtifactVersion,
  Plan,
  Rule,
  type Artifact,
  type PlanStep,
  type StoredRemoval,
} from "../projects/project-types.ts";
import { Attachment, BlobDescriptor } from "./attachment.ts";

export type PendingNote = {
  readonly seq: number;
  readonly text: string;
  readonly at: string;
};

type TurnOriginEntry = {
  readonly seq: number;
  readonly origins: readonly WorkOrigin[];
};

export type ChildMeta = Readonly<typeof ChildMetaShape.infer>;
export type ChildStatus = ChildMeta["status"];

export type BuilderModuleState = {
  readonly artifacts: readonly Artifact[];
  readonly plan: Plan | null;
  readonly stepAddedSeq: Readonly<Record<string, number>>;
  readonly following: readonly string[];
  readonly values: Readonly<Record<string, unknown>>;
  readonly rules: readonly Rule[];
  // When the coordinator last saved the app folder by hand, which settles a coder's unfinished work.
  readonly appSavedAt?: string;
  readonly removal?: StoredRemoval;
  readonly pendingNotes: readonly PendingNote[];
  readonly turnOrigins: readonly TurnOriginEntry[];
  readonly children: readonly ChildMeta[];
  readonly stoppedAtSeq: number;
};

export type BuilderModuleEvent = ModuleEventOf<
  typeof builderEvents,
  Record<never, never>,
  typeof builderInputs
>;

// Pure JSON-Schema-safe ArkType shapes (no defaults/transforms, no unregistered narrows, no UTF-16 length bounds).
const NonEmpty = type(/^.+$/su);
const QuestionIdShape = type(/^[A-Za-z0-9_-]{1,119}$/u);
const ChildRunIdShape = type(/^[A-Za-z0-9_-]{1,128}$/u);

export const WorkOriginShape = type({
  "+": "reject",
  plugin: NonEmpty,
  action: NonEmpty,
});

const AskedQuestionShape = type({
  "+": "reject",
  questions: type({
    "+": "reject",
    id: NonEmpty,
    question: NonEmpty,
    header: NonEmpty,
    options: type({
      "+": "reject",
      label: NonEmpty,
      description: "string",
    }).array(),
    multiple: "boolean",
    custom: "boolean",
  })
    .array()
    .atLeastLength(1),
}).or({
  "+": "reject",
  plugin: NonEmpty,
  action: NonEmpty,
  input: "Record<string, unknown>",
});

const ChildMetaShape = type({
  runId: ChildRunIdShape,
  plugin: "string",
  action: "string",
  workflow: "string",
  role: "string",
  "step?": "string",
  "concept?": "string",
  "record?": "unknown",
  "minutes?": "number",
  "kind?": "string",
  "title?": "string",
  "assignment?": "string",
  status: "'running' | 'paused' | 'completed' | 'failed' | 'cancelled'",
  state: "'working' | 'waiting'",
  startedAt: "string",
  stretchAt: "string",
  "workedMs?": "number",
  "pausedReason?": "string",
  "endedAt?": "string",
  "error?": "string",
  "origins?": WorkOriginShape.array(),
});

const ApprovedBlockerShape = type({
  plugin: "string",
  key: "string",
  statement: "string",
  "preRemovalAction?": { plugin: "string", action: "string", title: "string" },
});

export const QuestionResumeShape = type({
  mode: "'result' | 'rerun'",
  call: "Record<string, unknown>",
});

export const builderInputs = {
  artifactFiled: type({
    artifactId: "string",
    kind: "string",
    title: "string",
    version: ArtifactVersion,
  }),
  artifactApproved: type({
    artifactId: "string",
    version: "number.integer > 0",
    approvedAt: "string",
    "from?": "'pane' | 'screen'",
  }),
  artifactRemoved: type({ artifactId: "string" }),
  planSaved: type({ plan: Plan.or("null") }),
  followingSet: type({ handles: "string[]" }),
  valuesSaved: type({ values: "Record<string, unknown>" }),
  ruleAdded: type({ rule: Rule }),
  ruleRemoved: type({ id: "string" }),
  appSaved: type({ at: "string" }),
  removalStarted: type({
    at: "string",
    blockers: ApprovedBlockerShape.array(),
  }),
  preRemovalActionStarted: type({ key: "string", at: "string" }),
  preRemovalChecked: type({
    at: "string",
    outcome: "'ready' | 'blocked'",
    remaining: "string[]",
  }),
  removalCancelled: type({ at: "string" }),
  noteRecorded: type({
    text: "string",
    wakes: "boolean",
    at: "string",
    "contextPrefix?": "string",
    "attachments?": Attachment.array(),
    "origins?": WorkOriginShape.array(),
  }),
  openQuestion: type({
    questionId: QuestionIdShape,
    asked: AskedQuestionShape,
    "resume?": QuestionResumeShape,
    "origins?": WorkOriginShape.array(),
    at: "string",
  }),
  shellRecorded: type({
    id: "string",
    command: "string",
    status: "'running' | 'done'",
    "output?": "string",
    "code?": "number.integer",
    at: "string",
  }),
  childSaved: type({ child: ChildMetaShape }),
  folderFiled: type({ files: BlobDescriptor.array() }),
  stopTurn: type({ "reason?": "string", at: "string" }),
  errorReported: type({ text: "string", at: "string" }),
} as const;

export const builderEvents = {
  userTurnRecorded: type({
    text: "string",
    at: "string",
    "source?": "'person' | 'note'",
    "origins?": WorkOriginShape.array(),
  }),
  assistantTurnRecorded: type({ text: "string", at: "string" }),
  notesDelivered: type({
    count: "number.integer > 0",
    throughSeq: "number.integer >= 0",
    at: "string",
  }),
  questionAnswered: type({
    questionId: QuestionIdShape,
    answer: QuestionAnswer,
    at: "string",
  }),
  errorRecorded: type({ code: "string", message: "string", at: "string" }),
} as const;

export const builderModule = defineModule({
  name: "builder",
  inputs: builderInputs,
  events: builderEvents,
  state: { init: emptyBuilderModuleState, reduce: reduceBuilderModuleState },
});

export function emptyBuilderModuleState(): BuilderModuleState {
  return {
    artifacts: [],
    plan: null,
    stepAddedSeq: {},
    following: [],
    values: {},
    rules: [],
    pendingNotes: [],
    turnOrigins: [],
    children: [],
    stoppedAtSeq: 0,
  };
}

/** Deduplicates work origins in insertion order by `(plugin, action)`. */
export function mergeOrigins(
  ...lists: readonly (readonly WorkOrigin[] | undefined)[]
): WorkOrigin[] {
  const seen = new Set<string>();
  const merged: WorkOrigin[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const origin of list) {
      const key = `${origin.plugin}\0${origin.action}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({ plugin: origin.plugin, action: origin.action });
    }
  }
  return merged;
}

function lastRestingTurnSeq(kernel: RunState): number {
  for (let i = kernel.conversation.length - 1; i >= 0; i -= 1) {
    const entry = kernel.conversation[i];
    if (
      entry !== undefined &&
      entry.turn.role === "assistant" &&
      !entry.turn.content.some((block) => block.type === "tool_call")
    ) {
      return entry.seq;
    }
  }
  return 0;
}

/** Active waking turn origins from the Core run state, excluding settled turns. */
export function activeTurnOriginsOf(
  state: BuilderModuleState,
  kernel: RunState,
): WorkOrigin[] {
  if (kernel.status.status !== "running") return [];
  const settledSeq = Math.max(state.stoppedAtSeq, lastRestingTurnSeq(kernel));
  return mergeOrigins(
    ...state.turnOrigins
      .filter((entry) => entry.seq > settledSeq)
      .map((entry) => entry.origins),
  );
}

function appendTurnOrigins(
  state: BuilderModuleState,
  kernel: RunState,
  origins: readonly WorkOrigin[] | undefined,
): BuilderModuleState {
  const settledSeq = Math.max(state.stoppedAtSeq, lastRestingTurnSeq(kernel));
  const keptTurns = state.turnOrigins.filter((entry) => entry.seq > settledSeq);
  const nextTurns =
    origins !== undefined && origins.length > 0
      ? [...keptTurns, { seq: kernel.head, origins }]
      : keptTurns;
  return {
    ...state,
    turnOrigins: nextTurns,
  };
}

function reduceArtifactFiled(
  state: BuilderModuleState,
  data: (typeof builderInputs.artifactFiled)["infer"],
  filedSeq: number,
): BuilderModuleState {
  const existing = state.artifacts.find(
    (a) => a.artifactId === data.artifactId,
  );
  const sameContent = existing?.versions.at(-1)?.sha256 === data.version.sha256;
  if (sameContent && existing?.title === data.title) return state;
  if (!existing) {
    const { artifactId, kind, title, version } = data;
    const artifact = { artifactId, kind, title, filedSeq, versions: [version] };
    return { ...state, artifacts: [...state.artifacts, artifact] };
  }
  const artifacts = state.artifacts.map((artifact) => {
    if (artifact !== existing) return artifact;
    const renamed = { ...artifact, title: data.title };
    if (sameContent) return renamed;
    return {
      ...renamed,
      filedSeq,
      versions: [...artifact.versions, data.version],
    };
  });
  return { ...state, artifacts };
}

// A step or a check recorded as the removal was cancelled changes nothing.
const withRemoval = (
  state: BuilderModuleState,
  change: (removal: StoredRemoval) => StoredRemoval,
): BuilderModuleState =>
  state.removal === undefined
    ? state
    : { ...state, removal: change(state.removal) };

function stepAddedAt(step: PlanStep): string | null {
  if ("added" in step) return step.added;
  return null;
}

export function reduceBuilderModuleState(
  state: BuilderModuleState,
  event: BuilderModuleEvent,
  kernel: RunState,
): BuilderModuleState {
  if (event.class === "decision") {
    if (event.name === "notesDelivered") {
      return {
        ...state,
        pendingNotes: state.pendingNotes.filter(
          (n) => n.seq > event.data.throughSeq,
        ),
      };
    }
    if (event.name === "userTurnRecorded") {
      return appendTurnOrigins(state, kernel, event.data.origins);
    }
    if (event.name === "errorRecorded") {
      return {
        ...state,
        turnOrigins: [],
      };
    }
    return state;
  }
  if (event.class !== "input") return state;

  switch (event.name) {
    case "artifactFiled":
      return reduceArtifactFiled(state, event.data, kernel.head);
    case "artifactApproved":
      return {
        ...state,
        artifacts: state.artifacts.map((a) =>
          a.artifactId === event.data.artifactId &&
          (a.approvedVersion === undefined ||
            a.approvedVersion < event.data.version)
            ? {
                ...a,
                approvedVersion: event.data.version,
                approvedAt: event.data.approvedAt,
              }
            : a,
        ),
      };
    case "artifactRemoved":
      return {
        ...state,
        artifacts: state.artifacts.filter(
          (a) => a.artifactId !== event.data.artifactId,
        ),
      };
    case "planSaved": {
      const { plan } = event.data;
      const previous = new Map(
        state.plan?.steps.map((step) => [step.id, step]),
      );
      const stepAddedSeq = Object.fromEntries(
        (plan?.steps ?? []).map((step) => {
          const { id } = step;
          const prior = previous.get(id);
          if (!prior || stepAddedAt(step) !== stepAddedAt(prior))
            return [id, kernel.head];
          return [id, state.stepAddedSeq[id] ?? kernel.head];
        }),
      );
      return { ...state, plan, stepAddedSeq };
    }
    case "followingSet":
      return { ...state, following: [...event.data.handles] };
    case "valuesSaved":
      return { ...state, values: { ...state.values, ...event.data.values } };
    case "ruleAdded":
      return { ...state, rules: [...state.rules, event.data.rule] };
    case "ruleRemoved":
      return {
        ...state,
        rules: state.rules.filter((r) => r.id !== event.data.id),
      };
    case "appSaved":
      return { ...state, appSavedAt: event.data.at };
    case "removalStarted":
      return {
        ...state,
        removal: {
          startedAt: event.data.at,
          blockers: event.data.blockers,
          attempted: [],
          outcome: null,
        },
      };
    case "preRemovalActionStarted":
      return withRemoval(state, (removal) => ({
        ...removal,
        attempted: [...removal.attempted, event.data.key],
      }));
    case "preRemovalChecked":
      return withRemoval(state, (removal) => ({
        ...removal,
        outcome: event.data.outcome,
      }));
    case "removalCancelled": {
      const { removal: _removal, ...rest } = state;
      return rest;
    }
    case "noteRecorded":
      if (event.data.wakes) {
        return appendTurnOrigins(state, kernel, event.data.origins);
      }
      return {
        ...state,
        pendingNotes: [
          ...state.pendingNotes,
          { seq: kernel.head, text: event.data.text, at: event.data.at },
        ],
      };
    case "childSaved": {
      const next = event.data.child;
      const idx = state.children.findIndex((c) => c.runId === next.runId);
      return {
        ...state,
        children:
          idx === -1
            ? [...state.children, next]
            : state.children.map((c, i) => (i === idx ? next : c)),
      };
    }
    case "stopTurn":
      return {
        ...state,
        stoppedAtSeq: kernel.head,
        turnOrigins: [],
      };
    case "folderFiled":
    case "openQuestion":
    case "shellRecorded":
    case "errorReported":
      return state;
  }
}
