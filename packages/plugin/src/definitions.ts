import { type, type Type } from "arktype";
import type { DescribedField as Field } from "@corbits-builder/schemas/described-schema";
import type {
  ArtifactListItem,
  RunStatus,
} from "@corbits-builder/schemas/artifact";
import type {
  ReadyPlanOffer,
  Removes,
  SurfaceStatus,
} from "@corbits-builder/schemas/project";
import type {
  PlanStepStateName,
  PlanViewChild,
  PlanViewGroup,
} from "@corbits-builder/schemas/plan";
import { DirectorInstruction } from "@corbits-builder/schemas/activity";
import type { Fact, Workspace } from "./manifest.ts";
import type { Decision, UiSlot } from "./slots.ts";
import type { WhenSaved } from "./when-saved.ts";

// One field of an input or answer that is wrong: its problem, then what it takes.
export type WrongField = {
  field: string;
  problem: string;
  about?: string;
  choices?: Record<string, string>;
  otherwise?: string;
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// A JSON value, the form a json project value is saved in.
export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

// The project's values a plugin reads, by name; undefined where the project has none yet.
export type ProjectValues = Readonly<Record<string, unknown>>;

type Describe<Fields extends PropertyKey> = {
  summary: string;
  when: string;
  unless: string;
  whenSaved?: WhenSaved;
  fields: { [name in Fields]-?: Field };
};

export type Says = { doing: string; done: string; removes?: Removes };

type SurfaceSays<In, Out> = {
  label: (input: In) => string;
  chose?: (output: Out) => string | undefined;
};

// A filed artifact at the version the person was shown, such as a document they approved.
export type Shown = { artifactId: string; version: number };

/** A plan step as a surface reads it: where it stands, without its input or the person's marks. */
export type PlanStepRead = Pick<
  PlanViewChild,
  "id" | "title" | "plugin" | "action" | "state"
> & {
  plan: PlanViewGroup["plan"];
  summary: PlanViewChild["summary"];
};

/** A run the coordinator started for a plugin director, as a surface reads it. */
export type RunRead = {
  plugin: string;
  action: string;
  status: RunStatus;
  startedAt: string;
  endedAt: string | undefined;
};

/** A saved artifact at its latest version, without its content, as the server keeps it. */
export type ArtifactRead = Pick<
  ArtifactListItem,
  "artifactId" | "kind" | "version" | "filedAt" | "approvedVersion"
>;

/** A saved artifact at its latest version, as a start or an opening screen tells designs apart. */
export type FiledArtifact = ArtifactRead & {
  title: string;
  // The form factors a design is for, by key.
  formFactors?: readonly string[];
  // Whether it is one screen to pick a direction from, in a project for several form factors.
  idea?: true;
};

/** The project as a screen reads it when a call opens it: the values it reads and what is filed. */
export type OpeningProject = {
  values: ProjectValues;
  artifacts: readonly FiledArtifact[];
};

/** One plugin action origin carried by active coordinator or specialist work. */
export type WorkOrigin = {
  readonly plugin: string;
  readonly action: string;
};

export type ProjectRead = {
  value(name: string): unknown;
  setting(key: string): unknown;
  facts: ReadonlySet<Fact>;
  plan: readonly PlanStepRead[];
  planned: readonly {
    plan: string;
    state: PlanStepStateName;
    finished: boolean;
  }[];
  now: number;
  /**
   * working: the coordinator has a waking message, from the person or a note such as a run's report,
   * that it has not finished with. on: active work origins carried by unhandled waking notes,
   * in-flight handoffs, and running specialist agents (open questions live in `asking`, never here,
   * so waiting never looks like working).
   */
  coordinator: {
    working: boolean;
    on: readonly WorkOrigin[];
  };
  runs: readonly RunRead[];
  artifacts: readonly ArtifactRead[];
  asking: readonly { plugin: string; action: string }[];
  plans(group: string): readonly ReadyPlanOffer[];
};

type IntentResult = {
  saves: readonly { name: string; value: unknown }[];
  // What the coordinator is told, which a model reads, so it never carries a private value.
  note?: string;
  // The next version of a saved folder, such as a design, by its id.
  folder?: {
    of: string;
    edit: Readonly<Record<string, (text: string | undefined) => string>>;
  };
};

/**
 * Typed input-output mutation validated with ArkType that runs directly on Builder Server
 * and records into the Corbits Core event log.
 */
export type Intent<In> = {
  says: string;
  input: Type<In>;
  describe: Pick<Describe<keyof Type<In>["inferIn"]>, "fields">;
  writes: readonly string[];
  // false: its note waits for the coordinator's next turn instead of starting one.
  wakes?: false;
  run(project: ProjectRead, input: In): IntentResult;
};

/** Defines a typed plugin intent. */
export const defineIntent = <In>(intent: Intent<In>) => intent;

/**
 * UI surface rendered in one of the seven semantic responsive slots.
 */
export type Surface<In, Out, Prepared, Resources = unknown> = {
  slot: UiSlot;
  /** Artifact kind when this surface opens a clicked filed artifact (does not lock docking). */
  artifactKind?: string;
  reply?: string;
  decision?: Decision<
    Type<In>["infer"],
    Type<Out>["infer"],
    Prepared,
    Resources
  >;
  /**
   * Where the surface stands, from its state, in a word or two; only a stateful surface in a
   * main-pane slot has one. The host decides where it shows, by the surface's slot, and opens the
   * surface from there.
   */
  status?: (state: Prepared) => SurfaceStatus | undefined;
  state?: (project: ProjectRead) => Prepared | undefined;
  changesAt?: (project: ProjectRead) => number | undefined;
  fromProject?: (input: Type<In>["infer"], project: ProjectRead) => Prepared;
  input: Type<In>;
  output: Type<Out>;
  validate?: (
    input: Type<In>["infer"],
    project: ProjectValues,
  ) => readonly WrongField[];
  prepare?: (input: Type<In>["infer"], project: ProjectValues) => Prepared;
  /** The input the question keeps, from the call's own and the project, or why it cannot open. */
  opens?: (
    input: Type<In>["infer"],
    project: OpeningProject,
  ) => { input: Type<In>["infer"] } | { refused: string };
  /** Why an answer does not fit the question it answers, or undefined when it does. */
  refuses?: (
    output: Type<Out>["infer"],
    input: Type<In>["infer"],
  ) => string | undefined;
  describe: Describe<keyof Type<In>["inferIn"]> & {
    says?: SurfaceSays<Type<In>["infer"], Type<Out>["infer"]>;
  };
  writes?: Record<string, (output: Type<Out>["infer"]) => Json | undefined>;
  approves?: (output: Type<Out>["infer"]) => readonly Shown[];
  settles?: (output: Type<Out>["infer"]) => boolean;
  declines?: (output: Type<Out>["infer"]) => boolean;
};

/** Defines a plugin UI surface. */
export const defineSurface = <In, Out, Prepared, Resources = unknown>(
  surface: Surface<In, Out, Prepared, Resources>,
) => surface;

/**
 * Subagent director running through durable Corbits Core turns.
 */
export type Director<In> = {
  input: Type<In>;
  describe: Describe<keyof Type<In>["inferIn"]> & { says?: Says };
  record?: Type;
};

/** Defines a plugin director. */
export const defineDirector = <In>(director: Director<In>) => director;

// What a director is told to do. A length floor prevents placeholder doom loops.
export const Instruction = DirectorInstruction.and("string >= 40");

// ArkType Type instances are callable (typeof === "function") with a custom prototype, so instanceof Function is false.
const Callable = type("unknown").narrow(
  (value): value is (...args: never[]) => unknown =>
    typeof value === "function",
);

const DirectorShape = type({
  input: Callable,
  describe: {
    summary: "string",
    when: "string",
    unless: "string",
    fields: "Record<string, unknown>",
  },
});

const IntentShape = type({
  says: "string",
  input: Callable,
  run: "Function",
  writes: "unknown[]",
  describe: {
    fields: "Record<string, unknown>",
  },
});

const SurfaceShape = DirectorShape.and({ output: Callable });

/** Whether a module's default export is a director definition, as defineDirector makes one. */
export const isDirector = (value: unknown): value is Director<unknown> =>
  DirectorShape.allows(value);

/** Whether a module's default export is an intent definition, as defineIntent makes one. */
export const isIntent = (value: unknown): value is Intent<unknown> =>
  IntentShape.allows(value);

/** Whether a module's default export is a surface definition, as defineSurface makes one. */
export const isSurface = (
  value: unknown,
): value is Surface<unknown, unknown, unknown> => SurfaceShape.allows(value);

type AnyIntent = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  input: Type<any>;
  run: (...args: never[]) => IntentResult;
};

type IntentInputOf<I> = I extends { input: Type<infer In> } ? In : never;

export type BoundIntents<Intents extends Record<string, AnyIntent>> = {
  readonly [K in keyof Intents]: (
    input: IntentInputOf<Intents[K]>,
  ) => Promise<boolean | void>;
};

/**
 * Wraps the server intent dispatcher in a typed object matching the plugin's declared intents.
 * Zero codegen: calling `intents.name(input)` posts directly to the server intent route.
 */
export function bindIntents<const Intents extends Record<string, AnyIntent>>(
  intents: Intents,
  dispatch: (
    intent: string,
    input?: Record<string, unknown>,
  ) => Promise<boolean | void>,
): BoundIntents<Intents> {
  const bound: Record<string, (input: unknown) => Promise<boolean | void>> = {};
  for (const name of Object.keys(intents)) {
    bound[name] = (input: unknown) =>
      dispatch(name, input as Record<string, unknown> | undefined);
  }
  return bound as BoundIntents<Intents>;
}

// The files a plugin makes from its agent's workspace each time the workspace opens.
type WorkspaceInputs = (
  workspace: string,
  seed?: {
    values: Readonly<Record<string, unknown>>;
    concept?: { label: string; formFactors?: readonly string[] } | undefined;
  },
) => Promise<Record<string, string>>;

export const defineWorkspace = (workspace: Workspace) => workspace;

export const defineWorkspaceInputs = (inputs: WorkspaceInputs) => inputs;
