import { type, type Type } from "arktype";
import type { DescribedField as Field } from "@corbits-builder/schemas/described-schema";
import type { RunStatus } from "@corbits-builder/schemas/artifact";
import type { ReadyPlanOffer, Removes } from "@corbits-builder/schemas/project";
import type {
  PlanStepStateName,
  PlanViewChild,
  PlanViewGroup,
} from "@corbits-builder/schemas/plan";
import { SpecialistInstruction } from "@corbits-builder/schemas/activity";
import type { Fact, Workspace } from "./manifest.ts";
import type { ScreenPlaces } from "./places.ts";

// One field of an input or answer that is wrong: its problem, then what it takes, as its choices or,
// for a field with none, the rule its about states.
export type WrongField = {
  field: string;
  problem: string;
  about?: string;
  choices?: Record<string, string>;
  // The sentence after the choices, for a field that also takes something besides them.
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
  fields: { [name in Fields]-?: Field };
};

// What a person reads of a started action while it works and once done, such as "Writing the
// build plan". {thing} stands for the document or concept its work is about; a phrase that names
// one reads as its role's status while none is known.
// An action a ready-made plan names as its takeDown also says what it removes, which the person
// reads before agreeing.
export type Says = { doing: string; done: string; removes?: Removes };

// What a person reads of a screen in the conversation's map: its label from the input it was
// opened with, and what an answer chose.
type ScreenSays<In, Out> = {
  label: (input: In) => string;
  chose?: (output: Out) => string | undefined;
};

// A filed artifact at the version the person was shown, such as a document they approved.
export type Shown = { artifactId: string; version: number };

// A plan step as a screen reads it: where it stands, without its input or the person's marks.
export type PlanStepRead = Pick<
  PlanViewChild,
  "id" | "title" | "plugin" | "action" | "state"
> & {
  plan: PlanViewGroup["plan"];
  summary: PlanViewChild["summary"];
};

// A run the coordinator started for a plugin action, as a screen reads it.
export type RunRead = {
  plugin: string;
  action: string;
  status: RunStatus;
  startedAt: string;
  endedAt: string | undefined;
  // Why it stopped, when it was blocked.
  blocked: string | undefined;
};

export type ProjectRead = {
  // A project value as stored, null while the project has none.
  value(name: string): unknown;
  // A resolved setting of this plugin from workspace Settings; undefined when not declared.
  setting(key: string): unknown;
  facts: ReadonlySet<Fact>;
  plan: readonly PlanStepRead[];
  // Each ready-made plan the project's plan holds, with where its steps stand together and whether
  // nothing in it is left to do.
  planned: readonly {
    plan: string;
    state: PlanStepStateName;
    finished: boolean;
  }[];
  // The server's time of this read, in milliseconds since the epoch. A state that reads the clock
  // reads it here, so it depends on nothing but this read.
  now: number;
  // Whether the coordinator is mid-turn, and when that turn began or its last one ended, as an ISO
  // time; undefined until the server has seen it take a turn.
  coordinator: { working: boolean; since: string | undefined };
  // The coordinator's runs: those at work, and the ten that ended last.
  runs: readonly RunRead[];
  // The screens of the coordinator's open questions.
  asking: readonly { plugin: string; action: string }[];
  // The installed ready-made plans that list this group.
  plans(group: string): readonly ReadyPlanOffer[];
};

type TaskDone = {
  saves: readonly { name: string; value: unknown }[];
  // What the coordinator is told, which a model reads, so it never carries a private value.
  note?: string;
  // The next version of a saved folder, such as a design, by its id: each named file's new text,
  // made from its text in the latest version, or from undefined where that version has none.
  folder?: {
    of: string;
    edit: Readonly<Record<string, (text: string | undefined) => string>>;
  };
};

export type Task<In> = {
  says: string;
  input: Type<In>;
  // Only the person runs it, so a refusal of its input names its fields and nothing more.
  describe: Pick<Describe<keyof Type<In>["inferIn"]>, "fields">;
  writes: readonly string[];
  // false: its note waits for the coordinator's next turn instead of starting one.
  wakes?: false;
  run(project: ProjectRead, input: In): TaskDone;
};

export const defineTask = <In>(task: Task<In>) => task;

export type Screen<In, Out, Data, Prepared, Resources = unknown> = {
  places?: ScreenPlaces<
    Type<In>["infer"],
    Type<Out>["infer"],
    Prepared,
    Resources
  >;
  // The kind of filed artifact the screen shows more of, such as the design a review opens. While
  // the screen waits, the room opens it in place of that artifact's own page.
  shows?: string;
  // Run in the server for a screen shown without a question; undefined while it should not show.
  state?: (project: ProjectRead) => Prepared | undefined;
  // When, in the server's milliseconds since the epoch, the clock alone next changes what state
  // returns, such as a countdown's next minute; undefined while nothing it shows waits on the clock.
  changesAt?: (project: ProjectRead) => number | undefined;
  // Run in the server for each question that opens this screen, each time a person reads the plan:
  // what the view draws, from the question's input and the project as a shown screen's state reads
  // it. A screen that has it is prepared nowhere else.
  fromProject?: (input: Type<In>["infer"], project: ProjectRead) => Prepared;
  input: Type<In>;
  output: Type<Out>;
  data?: Type<Data>;
  // The fields of an input its schema takes that the screen still cannot show, each with what is
  // wrong; none when it can.
  validate?: (
    input: Type<In>["infer"],
    data: Type<Data>["infer"],
    project: ProjectValues,
  ) => readonly WrongField[];
  // What the view gets from a valid input.
  prepare?: (
    input: Type<In>["infer"],
    data: Type<Data>["infer"],
    project: ProjectValues,
  ) => Prepared;
  describe: Describe<keyof Type<In>["inferIn"]> & {
    says?: ScreenSays<Type<In>["infer"], Type<Out>["infer"]>;
  };
  // Each project value the answer saves, by its registered name, taken from the screen's output. It
  // is checked against the value's declared type when saved, so only a json value can be more than
  // text. null clears the value, for an answer that voids an earlier one; undefined leaves it as it
  // is, for an answer that says nothing about it.
  writes?: Record<string, (output: Type<Out>["infer"]) => Json | undefined>;
  // What the answer approves, each at the version the person was shown; the manifest's returns
  // says which facts that may make true.
  approves?: (output: Type<Out>["infer"]) => readonly Shown[];
  // The ids of the plan steps the answer cancels, read from ProjectRead's plan or the input the
  // question was shown with; a step that is done stays as it is.
  cancels?: (
    output: Type<Out>["infer"],
    input: Type<In>["infer"],
  ) => readonly string[];
  // Whether the answer finishes the screen's plan step; without it every answer does.
  settles?: (output: Type<Out>["infer"]) => boolean;
  // Whether the answer declines the screen's plan step, as the person declines one on the plan.
  declines?: (output: Type<Out>["infer"]) => boolean;
  // When set, attaching project materials while this screen is open settles it using the returned
  // output instead of requiring the person to submit the screen manually.
  settlesOnMaterials?: (payload: {
    names: readonly string[];
    message: string;
  }) => Type<Out>["infer"];
  // The one screen the host opens, never the coordinator, for a plan step whose plugin is off; its
  // input is HeldBackInput.
  heldBack?: true;
};

export const defineScreen = <In, Out, Data, Prepared, Resources = unknown>(
  screen: Screen<In, Out, Data, Prepared, Resources>,
) => screen;

// A workflow action's input and how the coordinator fills it, and the record its start may keep
// for each run, which the host stores against the run when this schema takes it.
export type Workflow<In> = {
  input: Type<In>;
  describe: Describe<keyof Type<In>["inferIn"]> & { says?: Says };
  record?: Type;
};

export const defineWorkflow = <In>(workflow: Workflow<In>) => workflow;

// What a specialist is told to do. A placeholder instruction repeated across turns ends the
// coordinator in a doom loop; a length floor the schema states gives it a refusal to act on instead.
export const Instruction = SpecialistInstruction.and("string >= 40");

/** Whether a module's default export is a workflow action's definition, as defineWorkflow makes one. */
export const isWorkflow = (value: unknown): value is Workflow<unknown> =>
  isRecord(value) &&
  typeof value["input"] === "function" &&
  isRecord(value["describe"]) &&
  typeof value["describe"]["summary"] === "string" &&
  typeof value["describe"]["when"] === "string" &&
  typeof value["describe"]["unless"] === "string" &&
  isRecord(value["describe"]["fields"]);

export const isTask = (value: unknown): value is Task<unknown> =>
  isRecord(value) &&
  typeof value["says"] === "string" &&
  typeof value["input"] === "function" &&
  typeof value["run"] === "function" &&
  Array.isArray(value["writes"]) &&
  isRecord(value["describe"]) &&
  isRecord(value["describe"]["fields"]);

/** Whether a module's default export is a screen, as defineScreen makes one. */
export const isScreen = (
  value: unknown,
): value is Screen<unknown, unknown, unknown, unknown> =>
  isRecord(value) && typeof value["output"] === "function" && isWorkflow(value);

// The files a plugin makes from its agent's workspace each time the workspace opens, by path inside
// the workspace's inputs folder, which the agent reads and cannot change.
const WorkspaceInputFiles = type({ "[string]": "string" });
type WorkspaceInputs = (
  workspace: string,
  // What the host knows of the project as the agent starts: its values, and the concept it designs.
  seed?: {
    values: Readonly<Record<string, unknown>>;
    concept?: { label: string } | undefined;
  },
) => Promise<typeof WorkspaceInputFiles.infer>;

export const defineWorkspace = (workspace: Workspace) => workspace;

export const defineWorkspaceInputs = (inputs: WorkspaceInputs) => inputs;

/** A phrase with the thing named, or without one, where it names none. */
export function saidOf(phrase: string, thing: string | undefined) {
  if (!phrase.includes("{thing}")) return phrase;
  if (thing === undefined) return undefined;
  return phrase.replaceAll("{thing}", thing);
}
