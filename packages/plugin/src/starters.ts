import { type, type Type } from "arktype";
import type { ApprovalGates } from "@corbits-builder/schemas/plan";
import type { FiledArtifact } from "./definitions.ts";
import type { DirectorActionBuilder, Fact } from "./manifest.ts";
import type { AppStarter } from "./stack.ts";

/** Each run a workflow action started, and each part of it that did not start, with why. */
export type Started = {
  runs: { runId: string; concept?: string }[];
  notStarted: { concept: string; reason: string }[];
  // What the coordinator should know of the runs beyond their ids, such as what still waits its turn.
  note?: string;
};

/** A run at work in the project, of any role, with the concept it works on when it has one. */
export type Working = {
  runId: string;
  role: string;
  state: "working" | "waiting" | "approval";
  concept?: string;
  // The form factors its design is for, by key.
  formFactors?: readonly string[];
};

/** One version of a document filed in the project. */
export type FiledVersion = {
  artifactId: string;
  version: number;
  sha256: string;
};

/** The project as it stands when a run's assignment is written. */
export type Filed = {
  // The current version of each filed document, by kind.
  versions: ReadonlyMap<string, FiledVersion>;
  // The version of the filed document of a kind the person approved, or undefined for none.
  approved(kind: string): number | undefined;
  // A filed document at a version, as an assignment names it: its title and the path where it sits
  // in the run's inputs folder, which the run reads with read_file.
  document(version: FiledVersion): {
    kind: string;
    title: string;
    path: string;
  };
  // A filed design at a version: its title, its DESIGN.md tokens and its stylesheet when it has one.
  design(
    version: FiledVersion,
  ): Promise<{ title: string; tokens: string; styles?: string }>;
  // The opening that names each filed document of these kinds and, with design, the chosen design,
  // where each sits read-only in the run's workspace; undefined when none of them is filed.
  startHere(kinds: readonly string[], design: boolean): string | undefined;
};

/**
 * One of several looks at the same work that the person compares before choosing one: its label
 * and the direction its run takes, with the form factors its design is for, by key.
 */
export type Concept = {
  label: string;
  direction: string;
  formFactors?: readonly string[];
  // One screen to pick a direction from, kept only in a project for several form factors, where a
  // call must tell such a design from a full one.
  idea?: true;
};

/** What became of one of the concepts started together: its run, why it has none, or what it waits for. */
export type StartedTogether =
  | { runId: string }
  | { error: string }
  | { waiting: string };

/**
 * What a start keeps for a run before its assignment: a record of the run, of the shape the action's
 * definition declares, stored against the run for whatever reads it back by the run; and project
 * values the action writes, saved as the run's own report_values would save them.
 */
export type Kept = {
  record?: unknown;
  values?: Readonly<Record<string, unknown>>;
};

/** What a starter may do in the project it starts work in, which only the host can do. */
export type StarterProject = {
  // The code a first build can start from, by name, as each plugin that brings one declares it.
  appStarters: ReadonlyMap<string, AppStarter>;
  // What is true of the project, from what the host stores; the go-ahead facts that the person's own
  // answers made true, not counting approvals left to Builder; which optional approval gates are on;
  // and each filed artifact at its latest version.
  state(): Promise<{
    facts: ReadonlySet<Fact>;
    personFacts: ReadonlySet<Fact>;
    approvalGates: ApprovalGates;
    // The facts that only skipped steps of the plan would have made true.
    skippedFacts?: ReadonlySet<Fact>;
    artifacts?: readonly FiledArtifact[];
  }>;
  // Each named project value as stored, null where the project has none yet.
  values(names: readonly string[]): Promise<Readonly<Record<string, unknown>>>;
  // The runs at work in the project, whoever started them.
  working(): Promise<readonly Working[]>;
  // What the coordinator can do to free a start that these runs hold back, named as it lists them.
  heldBack(runIds: string): string;
  // Deploys the installed workflow, as many runs at a time as are started; assignment writes the
  // run's first message from the project as it then stands, and the host adds the values block.
  // keep, when given, says what the host keeps for the run before the run gets its assignment, from
  // the same project as the assignment saw it.
  deploy(run: {
    workflow: string;
    correlation: string;
    assignment(filed: Filed): string | Promise<string>;
    keep?: ((filed: Filed) => Kept | Promise<Kept>) | undefined;
  }): Promise<{ runId: string }>;
  // Deploys the installed workflow once for each concept, each run recorded as that concept's. Each
  // concept reports its run, or why it did not start.
  startConcepts(run: {
    workflow: string;
    correlation: string;
    concepts: readonly Concept[];
    assignment(filed: Filed, concept: Concept): string;
  }): Promise<
    readonly (
      | { concept: string; runId: string }
      | { concept: string; error: string }
    )[]
  >;
  // Starts one run for each concept of a single call, a few at a time while the rest wait their turn,
  // and answers in the order of the concepts. The host files the design each run makes, and the
  // coordinator hears once, when none is left at work: again is the call that makes what is missing
  // then, and next what to do with those that are ready.
  startTogether(run: {
    workflow: string;
    concepts: readonly Concept[];
    assignment: (filed: Filed, concept: Concept) => string;
    again: string;
    next: string;
  }): Promise<readonly StartedTogether[]>;
};

/**
 * A plugin's look at project values the coordinator is saving, beside the project's own as they
 * stand: why they are not saved, in words that say what to save instead, or undefined to save them.
 */
export type ValuesCheck = (
  saving: Readonly<Record<string, unknown>>,
  project: Readonly<Record<string, unknown>>,
) => string | undefined;

/** A starter a plugin brings, which starts its run in the project with the action's skill packs. */
export type Starter = {
  // Why a start block is wrong for this starter, or undefined when it takes it.
  check(start: DirectorActionBuilder["start"]): string | undefined;
  // The input fields it reads, which every action it starts must take.
  reads: readonly string[];
  run(
    start: unknown,
    input: unknown,
    project: StarterProject,
    skills: string,
  ): Promise<Started>;
};

/**
 * A starter of one workflow: start is the start block it takes, input the fields of the action's
 * checked input it reads, and run starts the work in the project with the index of the action's
 * skill packs for the assignment.
 */
export function defineStarter<Start extends Type, Input extends Type<object>>(
  start: Start,
  input: Input,
  run: (
    start: Start["infer"],
    input: Input["infer"],
    project: StarterProject,
    skills: string,
  ) => Promise<Started>,
): Starter {
  return {
    check(raw: unknown) {
      const checked = start(raw);
      if (checked instanceof type.errors) return checked.summary;
      return undefined;
    },
    reads: input.props.map(({ key }) => String(key)),
    run: (raw, checked, project, skills) =>
      run(start.assert(raw), input.assert(checked), project, skills),
  };
}

/** The coordinator's instruction as a run's task, or, without one, to build what its documents describe. */
export function taskMessage(task: string | undefined): string {
  const trimmed = task?.trim();
  return trimmed !== undefined && trimmed.length > 0
    ? trimmed
    : "Build what these documents describe.";
}

/** A refusal the coordinator reads as it stands, such as a starter's reason for starting nothing. */
export class StartRefusal extends Error {}
