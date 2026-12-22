import type { Concept, StartedTogether } from "@corbits-builder/plugin";
import {
  FORM_FACTOR,
  formFactorKey,
  formFactorText,
  savedFormFactors,
} from "@corbits-builder/schemas/form-factor";
import { mergeOrigins } from "../core/project-module.ts";
import { createSerialQueue, type SerialQueue } from "../db/serial-queue.ts";
import { sameWork, type RunBatch, type RunRecord } from "./project-types.ts";
import { saveCommand } from "./session-files.ts";
import { AGENTS_FOLDER, newId, now, type SessionContext } from "./shared.ts";

// The designers one call starts together, one for each form factor: a few work at once and the rest
// wait, Builder files what each makes, and the coordinator hears of them all in one message. A run
// started on its own has no batch and passes through none of this.

// How many designers started together work at once in a project. The rest wait their turn.
const AT_ONCE = 4;

type Item = {
  batch: RunBatch;
  concept: Concept;
  key: string;
  epoch: number;
  start: () => Promise<{ runId: string }>;
};

/** What a session knows of its batches beyond the runs' own records. A restart loses it. */
type Board = {
  waiting: Item[];
  starting: Map<Item, Promise<void>>;
  // The batches whose call has not returned, which says itself what did not start.
  opening: Set<string>;
  // Why an item has no run, by batch and form factor.
  unstarted: Map<string, string>;
  // What each run said as it ended or paused.
  said: Map<string, string>;
  // The outcomes the coordinator has heard of, for each batch it has heard of.
  told: Map<string, Set<string>>;
  filing: SerialQueue;
};

const boards = new WeakMap<SessionContext, Board>();

function boardOf(session: SessionContext): Board {
  let board = boards.get(session);
  if (board === undefined) {
    board = {
      waiting: [],
      starting: new Map(),
      opening: new Set(),
      unstarted: new Map(),
      said: new Map(),
      told: new Map(),
      filing: createSerialQueue(),
    };
    boards.set(session, board);
  }
  return board;
}

const keyOf = ({ formFactors }: Pick<Concept, "formFactors">) =>
  (formFactors ?? []).join();
const placeOf = (batch: RunBatch, key: string) => `${batch.id}\0${key}`;

const halted = (session: SessionContext, epoch: number) =>
  session.isClosed || session.isStopping || session.stopEpoch !== epoch;

const runsOf = (session: SessionContext, batch: RunBatch) =>
  session.project.data.runs.filter((run) => run.batch?.id === batch.id);

/** Whether a later call took over a form factor of this batch, which then says no more of it. */
const takenOver = (
  session: SessionContext,
  batch: RunBatch,
  label: string,
  key: string,
) =>
  session.project.data.runs.some(
    (run) =>
      run.batch?.id !== batch.id &&
      run.concept === label &&
      keyOf(run) === key &&
      run.startedAt >= batch.at &&
      run.status !== "failed" &&
      run.status !== "cancelled",
  );

const stillFor = (session: SessionContext, key: string) =>
  savedFormFactors(session.project.data.values[FORM_FACTOR])
    .map(formFactorKey)
    .includes(key);

async function launch(session: SessionContext, item: Item) {
  const board = boardOf(session);
  const place = placeOf(item.batch, item.key);
  try {
    // A run that waited its turn is still part of the work its batch was started for.
    await session.withHandoff(
      mergeOrigins(
        ...runsOf(session, item.batch).map(({ origins }) => origins),
      ),
      item.start,
    );
  } catch (cause) {
    board.unstarted.set(
      place,
      cause instanceof Error ? cause.message : String(cause),
    );
  } finally {
    board.starting.delete(item);
  }
  await batchMoved(session, item.batch, item.epoch);
}

/** Starts what waits while there is room, and returns the batches that lost an item nobody wants now. */
function fill(session: SessionContext): RunBatch[] {
  const board = boardOf(session);
  board.waiting = board.waiting.filter(({ epoch }) => !halted(session, epoch));
  const lost: RunBatch[] = [];
  const busy = () => {
    const starting = new Set(
      [...board.starting.keys()].map(({ batch, key }) => placeOf(batch, key)),
    );
    const running = session.project.data.runs.filter(
      (run) =>
        run.batch !== undefined &&
        run.status === "running" &&
        !starting.has(placeOf(run.batch, keyOf(run))),
    );
    return starting.size + running.length;
  };
  while (busy() < AT_ONCE) {
    const item = board.waiting.shift();
    if (item === undefined) break;
    const { batch, concept, key } = item;
    if (
      stillFor(session, key) &&
      !takenOver(session, batch, concept.label, key)
    )
      board.starting.set(item, launch(session, item));
    else lost.push(batch);
  }
  return lost;
}

/** Why a concept needs no run of its own now: one waits its turn already, or is paused. */
function pending(session: SessionContext, { label, ...concept }: Concept) {
  const key = keyOf(concept);
  if (
    boardOf(session).waiting.some(
      (item) =>
        !halted(session, item.epoch) &&
        item.concept.label === label &&
        item.key === key,
    )
  )
    return "it is waiting its turn already";
  const paused = session.project.data.runs.find(
    (run) =>
      run.batch !== undefined &&
      run.status === "paused" &&
      run.concept === label &&
      keyOf(run) === key,
  );
  return (
    paused &&
    `${paused.runId} is paused on it: builder agents continue ${paused.runId} goes on, and builder agents stop ${paused.runId} lets another start`
  );
}

/**
 * Starts one run for each concept, as many at once as there is room for, and returns once each has
 * started, failed to, or waits. One that does not start leaves the others alone.
 */
export async function startTogether(
  session: SessionContext,
  {
    concepts,
    again,
    next,
    epoch,
    start,
  }: {
    concepts: readonly Concept[];
    again: string;
    next: string;
    epoch: number;
    start: (concept: Concept, batch: RunBatch) => Promise<{ runId: string }>;
  },
): Promise<StartedTogether[]> {
  const board = boardOf(session);
  const held = concepts.map((concept) => pending(session, concept));
  const fresh = concepts.filter((_, index) => held[index] === undefined);
  const batch: RunBatch = {
    id: newId("batch"),
    at: now(),
    formFactors: fresh.map(keyOf),
    again,
    next,
  };
  board.opening.add(batch.id);
  board.waiting.push(
    ...fresh.map((concept) => ({
      batch,
      concept,
      key: keyOf(concept),
      epoch,
      start: () => start(concept, batch),
    })),
  );
  fill(session);
  // One that fails to start makes room for the next, so this goes on until none is starting.
  for (;;) {
    const starting = [...board.starting]
      .filter(([item]) => item.batch.id === batch.id)
      .map(([, started]) => started);
    if (starting.length === 0) break;
    await Promise.all(starting);
  }
  board.opening.delete(batch.id);
  if (halted(session, epoch))
    throw new Error(session.isClosed ? "session_closed" : "session_stopping");
  const outcomes = concepts.map((concept, index): StartedTogether => {
    const waiting = held[index];
    if (waiting !== undefined) return { waiting };
    const key = keyOf(concept);
    const error = board.unstarted.get(placeOf(batch, key));
    if (error !== undefined) return { error };
    const run = runsOf(session, batch).find((each) => keyOf(each) === key);
    return run === undefined
      ? { waiting: "it starts by itself when another is done" }
      : { runId: run.runId };
  });
  if (outcomes.some((outcome) => !("error" in outcome)))
    void tellSoon(session, batch, epoch);
  return outcomes;
}

/**
 * Files the design a run of a batch made, as the coordinator's own builder files save would, or says
 * why it could not. One at a time, since each writes the coordinator's list of saved files.
 */
export function fileDesign(
  session: SessionContext,
  run: RunRecord,
): Promise<string | undefined> {
  return boardOf(session).filing(async () => {
    if (
      session.isClosed ||
      session.isStopping ||
      session.run(run.runId).status !== "running"
    )
      return undefined;
    const saved = await saveCommand(
      session,
      {
        operation: "save",
        path: `${AGENTS_FOLDER}/${run.runId}/out`,
        ...(run.concept === undefined ? {} : { title: run.concept }),
      },
      session.coordinatorWorkspace,
    );
    return saved.isError ? saved.content : undefined;
  });
}

/** Keeps what a run of a batch said as it ended or paused, for the message about them all. */
export function keepReply(
  session: SessionContext,
  runId: string,
  said: string,
) {
  boardOf(session).said.set(runId, said);
}

/** A run of the batch ended or paused: the next one takes its place, or the coordinator hears of all. */
export async function batchMoved(
  session: SessionContext,
  batch: RunBatch,
  epoch: number,
) {
  if (halted(session, epoch)) return;
  const lost = fill(session);
  for (const each of new Set([batch, ...lost]))
    await tell(session, each, epoch);
}

/** A run of the batch was stopped. Once the coordinator has heard of the batch, that is no news. */
export async function batchStopped(session: SessionContext, batch: RunBatch) {
  if (boardOf(session).told.has(batch.id)) return;
  await batchMoved(session, batch, session.stopEpoch);
}

/** Tells the coordinator how the batch came out, once, when none of it is at work or waits its turn. */
async function tell(session: SessionContext, batch: RunBatch, epoch: number) {
  const board = boardOf(session);
  const ofBatch = (item: Item) => item.batch.id === batch.id;
  const runs = runsOf(session, batch);
  if (
    runs.length === 0 ||
    board.opening.has(batch.id) ||
    board.waiting.some(ofBatch) ||
    [...board.starting.keys()].some(ofBatch) ||
    runs.some(({ status }) => status === "running")
  )
    return;
  // Two runs that end together both come here, and one that was continued comes again: each outcome is
  // told once.
  const told = board.told.get(batch.id) ?? new Set<string>();
  board.told.set(batch.id, told);
  const news = batch.formFactors.flatMap((key) => {
    const run = runs.findLast((each) => keyOf(each) === key);
    const outcome = run ? `${run.runId} ${run.status} ${run.stretchAt}` : key;
    if (told.has(outcome)) return [];
    told.add(outcome);
    return [{ key, run }];
  });
  const text = outcomeText(session, batch, news);
  if (text === undefined) return;
  await session.note(
    text,
    true,
    mergeOrigins(...runs.map(({ origins }) => origins)),
    epoch,
  );
}

/** Tells of a batch that was over before its call returned, without holding the call's answer back. */
async function tellSoon(
  session: SessionContext,
  batch: RunBatch,
  epoch: number,
) {
  try {
    await tell(session, batch, epoch);
  } catch (cause) {
    process.stderr.write(`Reporting ${batch.id} failed: ${String(cause)}\n`);
  }
}

/** What the coordinator hears of these form factors, or undefined when none is its business now. */
function outcomeText(
  session: SessionContext,
  batch: RunBatch,
  outcomes: readonly { key: string; run: RunRecord | undefined }[],
): string | undefined {
  const { said, unstarted } = boardOf(session);
  const label = runsOf(session, batch)[0]?.concept ?? "";
  const ready: string[] = [];
  const missing: string[] = [];
  const stopped: string[] = [];
  const paused: string[] = [];
  for (const { key, run } of outcomes) {
    if (!stillFor(session, key) || takenOver(session, batch, label, key))
      continue;
    const name = `${label} for ${formFactorText(key)}`;
    if (run === undefined) {
      const why =
        unstarted.get(placeOf(batch, key)) ??
        "the server restarted before its turn came";
      missing.push(`- ${name} did not start: ${why}`);
    } else if (run.status === "completed") {
      const filed = sameWork(session.project.data.artifacts, {
        kind: "design_option",
        title: label,
        formFactors: [key],
      });
      const version = filed?.versions.at(-1)?.version;
      const as =
        filed === undefined
          ? name
          : `${JSON.stringify(filed.title)}, ${filed.artifactId} v${String(version)}`;
      const reply = said.get(run.runId);
      ready.push(
        `- ${as}, by ${run.runId}${reply === undefined ? "" : `: ${reply}`}`,
      );
    } else if (run.status === "paused") {
      paused.push(
        said.get(run.runId) ??
          `${name}: ${run.runId} is paused. Next: builder agents continue ${run.runId}, or builder agents stop ${run.runId}.`,
      );
    } else if (run.status === "failed") {
      missing.push(`- ${name}, by ${run.runId}, failed: ${run.error ?? ""}`);
    } else {
      stopped.push(`- ${name}, by ${run.runId}, was stopped.`);
    }
  }
  const total = ready.length + missing.length + stopped.length + paused.length;
  if (total === 0) return undefined;
  const count =
    ready.length === total
      ? total === 1
        ? "The design is ready"
        : `All ${String(total)} designs are ready`
      : `${String(ready.length)} of the ${String(total)} designs ${ready.length === 1 ? "is" : "are"} ready`;
  const parts =
    ready.length === 0
      ? ["None of the designs is ready."]
      : [
          `${count}. Builder has filed ${ready.length === 1 ? "it" : "them"}, so there is nothing to save:\n${ready.join("\n")}`,
        ];
  if (missing.length + stopped.length > 0)
    parts.push(`Not made:\n${[...missing, ...stopped].join("\n")}`);
  if (paused.length > 0)
    parts.push(
      `${paused.join("\n\n")}\n\nBuilder files a design you continue once it is done, and tells you then.`,
    );
  if (missing.length > 0)
    parts.push(
      `Next: run this again. It makes only the designs that are missing${stopped.length > 0 ? ", the stopped ones too" : ""}, and Builder files them:\n${batch.again}`,
    );
  if (ready.length > 0)
    parts.push(
      ready.length === total
        ? `Next: ${batch.next}`
        : `When no more are to come: ${batch.next}`,
    );
  return parts.join("\n\n");
}
