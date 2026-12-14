// The modules Builder's directors carry. Their state is folded from the run's log, so what the
// seams count survives a worker restart and a hash takeover.
import {
  DIRECTOR_CALLED,
  DirectorCall,
} from "@corbits-builder/schemas/check-detail";
import { defineModule } from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import {
  BoundModelShape,
  FinishCheckReportShape,
  FinishCheckRequestShape,
} from "./shapes.ts";

export type BindingState = {
  readonly bound?: typeof BoundModelShape.infer;
  /** Assistant turns when `bound` was resolved, so a reply after it can show the model changed. */
  readonly boundAt?: number;
};

/**
 * The model a run's logical source is served by, asked on the run's first request and again once
 * a reply was served by another model.
 */
export const binding = defineModule({
  name: "binding",
  ops: {
    resolve: {
      input: type({ source: "string" }),
      output: BoundModelShape,
      idempotent: true,
    },
  },
  state: {
    init: (): BindingState => ({}),
    reduce: (state, event, kernel) =>
      event.class === "outcome" && event.result.ok
        ? { bound: event.result.output, boundAt: kernel.usage.assistantTurns }
        : state,
  },
});

export type SupervisionState = {
  /** Replies held since the last one that stood. */
  readonly held: number;
  /** Every note a seam showed, as the one turn it was shown in, so a note is never read as a new task. */
  readonly notes: readonly string[];
  /** The repeated-failure streak already noted, by its oldest call id. */
  readonly notedStreak?: string;
  /** The check-failure streak already noted, by its oldest call id. */
  readonly notedCheckStreak?: string;
  /** Assistant turns when `before` last asked for a compaction. */
  readonly compactedAt?: number;
  readonly blocked?: { readonly reason: string; readonly tried: string };
  /** Calls the director made itself, so each has an id of its own. */
  readonly called: number;
};

/** What the seams decide about a run's work: held replies, brakes, the blocked exit. */
export const supervision = defineModule({
  name: "supervision",
  events: {
    held: type({ note: "string" }),
    accepted: type({}),
    noted: type({ streak: "string" }),
    checkFailed: type({ streak: "string" }),
    showed: type({ note: "string" }),
    blocked: type({ reason: "string", tried: "string" }),
    compacting: type({ reason: "string" }),
    [DIRECTOR_CALLED]: DirectorCall,
  },
  ops: {
    finishChecks: {
      input: FinishCheckRequestShape,
      output: FinishCheckReportShape,
      idempotent: true,
    },
  },
  state: {
    init: (): SupervisionState => ({ held: 0, notes: [], called: 0 }),
    reduce: (state, event, kernel): SupervisionState => {
      if (event.class !== "decision") return state;
      switch (event.name) {
        case "held":
          return {
            ...state,
            held: state.held + 1,
            notes: [...state.notes, event.data.note],
          };
        case "accepted":
          return { ...state, held: 0 };
        case "noted":
          return { ...state, notedStreak: event.data.streak };
        case "checkFailed":
          return { ...state, notedCheckStreak: event.data.streak };
        case "showed":
          return { ...state, notes: [...state.notes, event.data.note] };
        case "blocked":
          return { ...state, blocked: event.data };
        case "compacting":
          return { ...state, compactedAt: kernel.usage.assistantTurns };
        case DIRECTOR_CALLED:
          return { ...state, called: state.called + 1 };
      }
      return state;
    },
  },
});

const SpawnedShape = type({
  childRunId: "string",
  plugin: "string",
  action: "string",
  "presents?": "string[]",
  "concept?": "string",
});
export type Spawned = typeof SpawnedShape.infer;

/** The children a coordinator started for plugin actions, by child run id. */
export const delegation = defineModule({
  name: "delegation",
  events: { spawned: SpawnedShape },
  state: {
    init: (): Readonly<Record<string, Spawned>> => ({}),
    reduce: (state, event) =>
      event.class === "decision" && event.name === "spawned"
        ? { ...state, [event.data.childRunId]: event.data }
        : state,
  },
});
