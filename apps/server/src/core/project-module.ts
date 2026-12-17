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
} from "../projects/project-types.ts";
import { Attachment, BlobDescriptor } from "./attachment.ts";

export type PendingNote = {
  readonly seq: number;
  readonly text: string;
  readonly at: string;
};

export type ChildMeta = Readonly<typeof ChildMetaShape.infer>;
export type ChildStatus = ChildMeta["status"];

export type BuilderModuleState = {
  readonly artifacts: readonly Artifact[];
  readonly allArtifactKeys: readonly string[];
  readonly plan: Plan | null;
  readonly following: readonly string[];
  readonly values: Readonly<Record<string, unknown>>;
  readonly rules: readonly Rule[];
  readonly pendingNotes: readonly PendingNote[];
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
  noteRecorded: type({
    text: "string",
    wakes: "boolean",
    at: "string",
    "contextPrefix?": "string",
    "attachments?": Attachment.array(),
  }),
  openQuestion: type({
    questionId: QuestionIdShape,
    asked: AskedQuestionShape,
    "resume?": QuestionResumeShape,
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
    allArtifactKeys: [],
    plan: null,
    following: [],
    values: {},
    rules: [],
    pendingNotes: [],
    children: [],
    stoppedAtSeq: 0,
  };
}

function reduceArtifactFiled(
  state: BuilderModuleState,
  data: (typeof builderInputs.artifactFiled)["infer"],
): BuilderModuleState {
  const existing = state.artifacts.find(
    (a) => a.artifactId === data.artifactId,
  );
  if (existing?.versions.at(-1)?.sha256 === data.version.sha256) return state;
  const key = `artifact:${data.artifactId}:${String(data.version.version)}`;
  const allArtifactKeys = state.allArtifactKeys.includes(key)
    ? state.allArtifactKeys
    : [...state.allArtifactKeys, key];
  const artifacts = existing
    ? state.artifacts.map((a) =>
        a.artifactId === data.artifactId
          ? { ...a, title: data.title, versions: [...a.versions, data.version] }
          : a,
      )
    : [
        ...state.artifacts,
        {
          artifactId: data.artifactId,
          kind: data.kind,
          title: data.title,
          versions: [data.version],
        },
      ];
  return { ...state, artifacts, allArtifactKeys };
}

export function reduceBuilderModuleState(
  state: BuilderModuleState,
  event: BuilderModuleEvent,
  kernel: RunState,
): BuilderModuleState {
  if (event.class === "decision") {
    if (event.name !== "notesDelivered") return state;
    return {
      ...state,
      pendingNotes: state.pendingNotes.filter(
        (n) => n.seq > event.data.throughSeq,
      ),
    };
  }
  if (event.class !== "input") return state;

  switch (event.name) {
    case "artifactFiled":
      return reduceArtifactFiled(state, event.data);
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
    case "planSaved":
      return { ...state, plan: event.data.plan };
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
    case "noteRecorded":
      if (event.data.wakes) return state;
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
      return { ...state, stoppedAtSeq: kernel.head };
    case "folderFiled":
    case "openQuestion":
    case "shellRecorded":
    case "errorReported":
      return state;
  }
}
