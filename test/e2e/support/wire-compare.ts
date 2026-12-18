/**
 * Compares what the hub answered in a replayed scenario with the recording of it
 * (`test/fixtures/wire/<scenario>/`), on the parts the web reads: the run's course and the frame
 * types of each model call, the keys the web reads of each frame, cumulative live text, the
 * conversation's turns, questions, threads and events, the steps, the approval rows, the mail and
 * answer responses and the live run states.
 *
 * The recordings were captured from the hub before it ran on Corbits Core. Ids, timestamps and
 * `seq` differ by construction and are normalised; every other normalisation is a difference the
 * move to Core made on purpose, applied where it is written, with its reason. Anything else is
 * returned as a difference.
 */
import { join } from "node:path";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Reading = { moment: string; status: number; body: Json };

async function readJson<T>(folder: string, file: string): Promise<T> {
  return (await Bun.file(join(folder, file)).json()) as T;
}

async function readText(
  folder: string,
  file: string,
): Promise<string | undefined> {
  const handle = Bun.file(join(folder, file));
  return (await handle.exists()) ? handle.text() : undefined;
}

// ---- Ids and timestamps ----

// Order matters: a gate ref contains a run id, an address contains a run id.
const ID_PATTERNS: readonly [RegExp, string][] = [
  [/__signal__:[0-9a-f-]{36}/g, "<gate>"],
  [/\b[cr]-[0-9a-f]{32}~(?:answer|approval)-\d+-\d+/g, "<gate>"],
  // An approval is named by its gate on Core (its id is the gate's ref).
  [/\bapr_[0-9a-f]{32}\b/g, "<gate>"],
  [/<sml_[0-9a-f]+@[a-z0-9.-]+>/g, "<id>"],
  [/<[0-9a-f]{8}-[0-9a-f-]{27}@[a-z0-9.-]+>/g, "<id>"],
  [/\brun_[0-9a-f]{32}\b/g, "<run>"],
  [/\b[cr]-[0-9a-f]{32}\b/g, "<run>"],
  [/\btnt_[0-9a-f]{32}\b/g, "<tenant>"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "<id>"],
  [/\b[0-9a-f]{64}\b/g, "<hash>"],
  // A declined tool call's result is the runtime's own sentence around the person's note.
  [/^denied by approver: /g, "<declined>: "],
  [/^The request to run [a-z_]+ was declined: /g, "<declined>: "],
  // How long a package install took, as bun reports it.
  [/\[\d+(?:\.\d+)?m?s\]/g, "<duration>"],
];
const TIME_KEYS = new Set([
  "at",
  "createdAt",
  "resolvedAt",
  "receivedAt",
  "timestamp",
  "seq",
]);

export function normalisedText(text: string): string {
  return ID_PATTERNS.reduce(
    (out, [pattern, to]) => out.replace(pattern, to),
    text,
  );
}

// Keys the wire renamed on Core: the recordings name a gate's ref id `signalName`.
const RENAMED_KEYS: Readonly<Record<string, string>> = {
  signalName: "gateRef",
};

/** The value with ids replaced by their kind and timestamps and `seq` left out. */
export function normalised(value: Json): Json {
  if (typeof value === "string") return normalisedText(value);
  if (Array.isArray(value)) return value.map(normalised);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !TIME_KEYS.has(key))
        .map(([key, item]) => [
          RENAMED_KEYS[key] ?? normalisedText(key),
          normalised(item),
        ]),
    );
  return value;
}

/** JSON with object keys in order, so key order never counts as a difference. */
const show = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
        )
      : item,
  );

/**
 * A moment taken when a specialist ended: the coordinator's turn on its end notice races it, on
 * either hub, so at that moment only the specialist's side and the questions are compared; the
 * coordinator's turns, threads, events and state are compared at the moments after it rests.
 */
const racesTheCoordinator = (moment: string) => moment.endsWith(" ended");

// ---- Streams ----

type Frame = { event: string; type: string; data: Record<string, Json> };

function parseStream(text: string): Frame[] {
  return text.split("\n\n").flatMap((block): Frame[] => {
    const event = /^event: (.*)$/m.exec(block)?.[1];
    if (event === undefined) return [];
    if (event !== "run") return [{ event, type: event, data: {} }];
    const raw = /^data: (.*)$/m.exec(block)?.[1] ?? "{}";
    const parsed = JSON.parse(raw) as {
      type: string;
      data?: Record<string, Json>;
    };
    return [{ event, type: parsed.type, data: parsed.data ?? {} }];
  });
}

// What the web reads of each frame (apps/web/src/api/run-stream.ts, chat/live-run.ts), which is
// what the hub puts in each: the keys outside this list were the capture's and are dropped.
const READ_KEYS: Record<string, readonly string[]> = {
  "inference.text.delta": ["partial"],
  "inference.thinking.delta": ["partial"],
  "inference.tool_call.delta": ["partial"],
  "inference.tool_call.end": ["callId", "name", "arguments"],
  "tool.done": ["result"],
  "message.run.ended": ["status"],
};

/** A model call: the frames from its `inference.start` to its `inference.done` or `inference.error`. */
type Call = Frame[];

function modelCalls(frames: readonly Frame[], fromCapture: boolean): Call[] {
  const calls: Call[] = [];
  let current: Call | undefined;
  for (const frame of frames) {
    if (frame.event !== "run") continue;
    let type = frame.type;
    if (fromCapture) {
      // Usage is read from the run, so the hub maps no usage event to a frame.
      if (type === "inference.usage") continue;
      // The hub sends every change of the live partial as a delta; the capture's first frame of
      // a call, carrying its name and no arguments yet, is that first change.
      if (type === "inference.tool_call.start")
        type = "inference.tool_call.delta";
    }
    if (type === "inference.start") {
      current = [{ ...frame, type }];
      calls.push(current);
      continue;
    }
    if (current === undefined) continue;
    current.push({ ...frame, type });
    if (type === "inference.done" || type === "inference.error")
      current = undefined;
  }
  return calls;
}

// The frames outside a model call's deltas that the web folds into a run's state.
const COURSE = new Set([
  "message.run.started",
  "message.run.ended",
  "reactor.done",
  "reactor.error",
  "inference.start",
  "inference.done",
  "inference.error",
  "tool.done",
]);

// On Core a run waiting on the person's answer ends its message run, and the answer opens the next
// one, named by the gate (PLAN 4.10); the hub before Core kept one message run across the wait.
const GATE_ID = /^(?:answer|approval)-\d+-\d+$/;
const wokenByAnswer = (frame: Frame) =>
  frame.type === "message.run.started" &&
  typeof frame.data["messageId"] === "string" &&
  GATE_ID.test(frame.data["messageId"]);

const course = (frames: readonly Frame[]) => {
  const followed = frames.filter(
    (frame) => frame.event === "run" && COURSE.has(frame.type),
  );
  return followed
    .filter(
      (frame, index) =>
        !wokenByAnswer(frame) &&
        !(
          frame.type === "message.run.ended" &&
          followed[index + 1] !== undefined &&
          wokenByAnswer(followed[index + 1]!)
        ),
    )
    .map((frame) => frame.type);
};

const collapsed = (call: Call) =>
  call
    .map(({ type }) => type)
    .filter(
      (type, index, all) =>
        !(type.endsWith(".delta") && all[index - 1] === type),
    );

const readKeys = (frame: Frame) => {
  const keys = READ_KEYS[frame.type] ?? [];
  const present = keys.filter((key) => key in frame.data);
  if (frame.type === "tool.done") {
    const result = frame.data["result"];
    if (result !== null && typeof result === "object" && !Array.isArray(result))
      present.push(
        ...Object.entries(result)
          // isError is read as `=== true`; absent and false read the same.
          .filter(([key, value]) => !(key === "isError" && value === false))
          .map(([key]) => `result.${key}`),
      );
  }
  return present.sort().join(",");
};

const partialText = (frame: Frame): string | undefined => {
  const partial = frame.data["partial"];
  return partial !== null &&
    typeof partial === "object" &&
    !Array.isArray(partial)
    ? (partial["text"] as string | undefined)
    : undefined;
};

// Done checks name the commit the saved app was at when the workspace has saved one, which the
// capture's had not and Core's waits for. The web never reads it (agent-activity's DoneChecks).
function withoutCommit(content: Json): Json {
  if (typeof content !== "string") return content;
  const parsed = JSON.parse(content) as Json;
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    return content;
  const { commit: _commit, ...rest } = parsed;
  return JSON.stringify(rest);
}

function compareStream(
  name: string,
  captured: string,
  replayed: string,
): string[] {
  const out: string[] = [];
  const old = parseStream(captured);
  const fresh = parseStream(replayed);
  const oldCalls = modelCalls(old, true);
  const newCalls = modelCalls(fresh, false);
  const oldTypes = oldCalls.map(collapsed);
  // The capture's run was ended by the old runtime's loop detector on a third identical batch of checks.
  // Core has none: the held-reply limit ends the run as designed, after the replies past it, which
  // the capture has no calls to compare with.
  const cutByLoop = old.some(
    (frame) =>
      frame.type === "reactor.error" &&
      String(frame.data["error"]).startsWith("Doom loop detected"),
  );
  const newTypes = newCalls
    .map(collapsed)
    .slice(0, cutByLoop ? oldTypes.length : undefined);
  if (show(oldTypes) !== show(newTypes))
    out.push(
      `${name} stream, frame types per model call: captured ${show(oldTypes)}, replayed ${show(newTypes)}`,
    );

  // The keys the web reads, per frame type, over the whole stream.
  const keysByType = (frames: readonly Frame[], fromCapture: boolean) => {
    const found = new Map<string, Set<string>>();
    for (const call of modelCalls(frames, fromCapture))
      for (const frame of call) {
        const set = found.get(frame.type) ?? new Set<string>();
        set.add(readKeys(frame));
        found.set(frame.type, set);
      }
    for (const frame of frames)
      if (frame.type === "tool.done" || frame.type === "message.run.ended") {
        const set = found.get(frame.type) ?? new Set<string>();
        set.add(readKeys(frame));
        found.set(frame.type, set);
      }
    return found;
  };
  const oldKeys = keysByType(old, true);
  const newKeys = keysByType(fresh, false);
  for (const [type, keys] of oldKeys) {
    const a = [...keys].sort();
    const b = [...(newKeys.get(type) ?? [])].sort();
    if (show(a) !== show(b))
      out.push(
        `${name} stream, keys the web reads of ${type}: captured ${show(a)}, replayed ${show(b)}`,
      );
  }

  // The live text of each call only grows, and ends as the captured call's did.
  newCalls.forEach((call, index) => {
    let previous = "";
    for (const frame of call) {
      const text = partialText(frame);
      if (text === undefined) continue;
      if (!text.startsWith(previous))
        out.push(
          `${name} stream, call ${String(index + 1)}: partial.text is not cumulative (${show(previous)} then ${show(text)})`,
        );
      previous = text;
    }
    const capturedCall = oldCalls[index];
    const capturedText =
      capturedCall
        ?.map(partialText)
        .filter((text) => text !== undefined)
        .at(-1) ?? "";
    if (
      capturedCall !== undefined &&
      normalisedText(capturedText) !== normalisedText(previous)
    )
      out.push(
        `${name} stream, call ${String(index + 1)}: streamed text ${show(previous)}, captured ${show(capturedText)}`,
      );
  });

  // The run's course as the web follows it, over the whole stream: when it runs and ends
  // (message.run.*, reactor.*), each model call and each result, in order.
  const capturedCourse = course(old);
  const replayedCourse = course(fresh);
  // A capture cut by the loop detector ends in its error and the run's end; what Core does after
  // that point has nothing captured to compare with.
  const comparedCourse = cutByLoop
    ? replayedCourse.slice(0, capturedCourse.length - 2)
    : replayedCourse;
  const expectedCourse = cutByLoop
    ? capturedCourse.slice(0, -2)
    : capturedCourse;
  if (show(expectedCourse) !== show(comparedCourse))
    out.push(
      `${name} stream, the run's course: captured ${show(expectedCourse)}, replayed ${show(comparedCourse)}`,
    );

  // Every call result the captured stream showed is shown, with the same content.
  const results = (frames: readonly Frame[]) =>
    new Map(
      frames.flatMap((frame) => {
        const result = frame.data["result"];
        if (
          frame.type !== "tool.done" ||
          result === null ||
          typeof result !== "object" ||
          Array.isArray(result)
        )
          return [];
        const callId = String(result["callId"]);
        const content = result["content"] ?? null;
        return [
          [
            callId,
            normalised(
              callId.startsWith("done-checks-")
                ? withoutCommit(content)
                : content,
            ),
          ],
        ];
      }),
    );
  const shown = results(fresh);
  for (const [callId, content] of results(old)) {
    if (!shown.has(callId))
      out.push(`${name} stream: no tool.done for ${show(callId)}`);
    else if (show(shown.get(callId)) !== show(content))
      out.push(
        `${name} stream, tool.done for ${show(callId)}: captured ${show(content)}, replayed ${show(shown.get(callId))}`,
      );
  }
  return out;
}

// ---- Conversation ----

type Turn = { role: string; text: string };
type Thread = { participants?: Json; turns: Turn[] };
type Question = { status: string; asked: Json; answer?: Json };
type WireEvent = { type: string; body: Record<string, Json> };
type Conversation = {
  events?: WireEvent[];
  turns?: Turn[];
  threads?: Thread[];
  questions?: Question[];
};

/** A question's ids (the capture's uuids, Core's `q1`) as their place in the question. */
function questionShape(question: Question): Json {
  const ids = new Map<string, string>();
  const asked = question.asked as { questions?: { id?: string }[] } | null;
  const questions = (asked?.questions ?? []).map((each, index) => {
    if (each.id !== undefined)
      ids.set(each.id, `<question ${String(index + 1)}>`);
    return { ...each, id: `<question ${String(index + 1)}>` };
  });
  const answers = (
    question.answer as { answers?: Record<string, Json> } | undefined
  )?.answers;
  return normalised({
    status: question.status,
    asked:
      asked?.questions === undefined ? question.asked : { ...asked, questions },
    ...(question.answer === undefined
      ? {}
      : {
          answer:
            answers === undefined
              ? question.answer
              : {
                  answers: Object.fromEntries(
                    Object.entries(answers).map(([id, value]) => [
                      ids.get(id) ?? id,
                      value,
                    ]),
                  ),
                },
        }),
  } as Json);
}

/** A child's report mail in the capture, which reached the coordinator as a message from a run. */
const fromRun = (event: WireEvent) => {
  const from = (
    event.body["payload"] as { headers?: { from?: string } } | undefined
  )?.headers?.from;
  return typeof from === "string" && /^"?run_/.test(from);
};

const CHILD_END_NOTE =
  /^Hub note, not from the person: [\s\S]* in run run_[0-9a-f]{32} (?:failed|was stopped) before finishing/;

/** The hub's mail of its note that a child failed or was stopped, in the capture. */
const childEndNote = (event: WireEvent) =>
  (
    event.body["payload"] as { parts?: { text?: string }[] } | undefined
  )?.parts?.some((part) => CHILD_END_NOTE.test(part.text ?? "")) === true;

function eventShape(
  events: readonly WireEvent[],
  fromCapture: boolean,
): string[] {
  return events
    .filter((event) => {
      if (!fromCapture) return true;
      // The hub maps no Core event to these: they were the capture's workflow bookkeeping.
      if (event.type === "RunStarted" || event.type === "StepStarted")
        return false;
      // A child's end reaches the coordinator as `input.childEnded`, which the hub maps to no
      // event; the capture carried it as the child's report mail.
      if (event.type === "SignalReceived" && fromRun(event)) return false;
      // The hub mailed its note of a child that failed or was stopped; on Core the note comes with
      // the child's end, which is no event either.
      if (event.type === "SignalReceived" && childEndNote(event)) return false;
      // The web reads only input parks, received signals and a failure of a run's events
      // (api/decisions.ts, chat/live-turn.model.ts); the hub sends no other.
      if (event.type === "SignalAwaited")
        return event.body["parkKind"] === "input";
      return event.type === "SignalReceived" || event.type === "RunFailed";
    })
    .map((event) => {
      const park = event.body["parkKind"];
      return typeof park === "string" ? `${event.type}(${park})` : event.type;
    });
}

/**
 * A thread's turns as the hub builds them: the assignment and the child's result. The capture
 * also put the coordinator's reply after the result in the thread.
 */
function threadShape(
  thread: Thread,
  fromCapture: boolean,
  live: ReadonlySet<string> = new Set(),
): Json {
  const turns = thread.turns.map(({ role }) => role);
  const result = turns.indexOf("participant");
  // The capture's child mailed its report before its run ended, so a reading taken between the two
  // shows the report of a child still working. On Core the report is the child's end.
  const participants = Array.isArray(thread.participants)
    ? thread.participants
    : [];
  const reported = participants.some(
    (role) => typeof role === "string" && live.has(role),
  )
    ? result
    : result + 1;
  return normalised({
    participants: thread.participants ?? null,
    turns: fromCapture && result >= 0 ? turns.slice(0, reported) : turns,
  });
}

/**
 * A person turn as compared: a hub note by its first paragraph, the line the person reads. The rest
 * is for the coordinator, and its recorded reason is the runtime's own error text.
 */
function turnText({ role, text }: Turn): string {
  const said = text.startsWith("Hub note, not from the person: ")
    ? (text.split(/\r?\n\r?\n/, 1)[0] ?? text)
    : text;
  return `${role}: ${normalisedText(said)}`;
}

function compareConversation(
  captured: Reading[],
  replayed: Reading[],
  liveAt: (moment: string) => ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const old of captured) {
    const fresh = replayed.find(({ moment }) => moment === old.moment);
    const at = `conversation/events at "${old.moment}"`;
    if (fresh === undefined) {
      out.push(`${at}: not read`);
      continue;
    }
    if (old.status !== fresh.status) {
      out.push(
        `${at}: status ${String(fresh.status)}, captured ${String(old.status)}`,
      );
      continue;
    }
    const a = old.body as Conversation;
    const b = fresh.body as Conversation;
    const turns = (body: Conversation) => (body.turns ?? []).map(turnText);
    const races = racesTheCoordinator(old.moment);
    if (!races && show(turns(a)) !== show(turns(b)))
      out.push(`${at}: turns ${show(turns(b))}, captured ${show(turns(a))}`);
    const questions = (body: Conversation) =>
      (body.questions ?? []).map(questionShape);
    if (show(questions(a)) !== show(questions(b)))
      out.push(
        `${at}: questions ${show(questions(b))}, captured ${show(questions(a))}`,
      );
    const threadsA = (a.threads ?? []).map((thread) =>
      threadShape(thread, true, liveAt(old.moment)),
    );
    const threadsB = (b.threads ?? []).map((thread) =>
      threadShape(thread, false),
    );
    if (!races && show(threadsA) !== show(threadsB))
      out.push(`${at}: threads ${show(threadsB)}, captured ${show(threadsA)}`);
    const eventsA = eventShape(a.events ?? [], true);
    const eventsB = eventShape(b.events ?? [], false);
    if (!races && show(eventsA) !== show(eventsB))
      out.push(`${at}: events ${show(eventsB)}, captured ${show(eventsA)}`);
  }
  return out;
}

// ---- Steps ----

type StepReading = {
  moment: string;
  runs: Record<string, { status: number; body: Json }>;
};
type Step = { name: string; result?: { content: Json; isError?: boolean } };

// The capture cut a tool result over its limit at the tool and ended it with this note; Core's
// agent-runtime hands the model the whole result and trims old ones when it compacts (CONTRACTS,
// wave-2 agent-runtime). The steps route shows a result's last 4096 characters, so a result the
// capture shows cut is compared as present, not by its text.
const CUT_AT_THE_TOOL =
  /\[Tool output truncated: omitted \d+ chars\. Full output available at tool-output:\/\/\//;

function stepShape(
  body: Json,
  fromCapture: boolean,
  cut: ReadonlySet<string>,
): Json {
  const { status, steps } = body as {
    status?: string;
    steps?: (Step & { callId?: string })[];
  };
  return normalised({
    // A run not yet started was `deployed` in the capture; the wire names it `pending` on Core.
    status: fromCapture && status === "deployed" ? "pending" : (status ?? null),
    steps: (steps ?? []).map((step) => {
      if (step.result === undefined) return { name: step.name, result: null };
      const shown =
        typeof step.result.content === "string" &&
        (fromCapture
          ? CUT_AT_THE_TOOL.test(step.result.content)
          : cut.has(step.callId ?? ""));
      return {
        name: step.name,
        result: {
          content: shown ? "<cut at the tool>" : step.result.content,
          isError: step.result.isError === true,
        },
      };
    }),
  } as Json);
}

/** The calls whose results the capture shows cut at the tool. */
function cutCalls(readings: readonly StepReading[]): Set<string> {
  const cut = new Set<string>();
  for (const reading of readings)
    for (const { body } of Object.values(reading.runs))
      for (const step of (
        body as { steps?: (Step & { callId?: string })[] } | null
      )?.steps ?? [])
        if (
          typeof step.result?.content === "string" &&
          CUT_AT_THE_TOOL.test(step.result.content) &&
          step.callId !== undefined
        )
          cut.add(step.callId);
  return cut;
}

function compareSteps(
  captured: StepReading[],
  replayed: StepReading[],
  seeded: boolean,
  read: (moment: string) => boolean,
): string[] {
  const out: string[] = [];
  const cut = cutCalls(captured);
  for (const old of captured) {
    if (!read(old.moment)) continue;
    const fresh = replayed.find(({ moment }) => moment === old.moment);
    for (const [run, reading] of Object.entries(old.runs)) {
      const at = `steps of the ${run} at "${old.moment}"`;
      const other = fresh?.runs[run];
      // A seeded project's coordinator has no Core run before its first message,
      // so there are no steps to read before it; the capture read none either.
      if (other === undefined && seeded && run === "coordinator") {
        const steps =
          (reading.body as { steps?: unknown[] } | null)?.steps ?? [];
        if (steps.length === 0) continue;
      }
      if (other === undefined) {
        out.push(`${at}: not read`);
        continue;
      }
      if (reading.status !== other.status) {
        out.push(
          `${at}: status ${String(other.status)}, captured ${String(reading.status)}`,
        );
        continue;
      }
      const a = stepShape(reading.body, true, cut);
      const b = stepShape(other.body, false, cut);
      if (show(a) !== show(b))
        out.push(`${at}: ${show(b)}, captured ${show(a)}`);
    }
  }
  return out;
}

// ---- Approvals ----

// The row the web reads (packages/client ToolApproval), on both sides:
// the capture's rows also carry keys the web never reads (its tenant, run, agent address and
// correlation id).
const APPROVAL_KEYS = [
  "anchorRunId",
  "createdAt",
  "id",
  "status",
  "toolArguments",
  "toolDefinition",
];

type ApprovalReadings = {
  readings: { moment: string; pending: Reading; decided: Reading }[];
  decisions: (Reading & { request: Json })[];
};

function pendingShape(body: Json): Json {
  const rows = (
    (body as { data?: Record<string, Json>[] } | null)?.data ?? []
  ).map((row) => {
    const kept = Object.fromEntries(
      Object.entries(row).filter(([key]) => APPROVAL_KEYS.includes(key)),
    );
    return {
      keys: Object.keys(kept).sort(),
      status: kept["status"] ?? null,
      tool:
        (kept["toolDefinition"] as { name?: string } | undefined)?.name ?? null,
      toolArguments: kept["toolArguments"] ?? null,
    };
  });
  return normalised({ rows, keys: Object.keys(body as object).sort() } as Json);
}

// A decided approval's `documents` could only ever be empty and the web never read it, so Core's
// rows leave it out.
const decidedKeys = (row: Record<string, Json>) =>
  Object.keys(row)
    .filter((key) => !(key === "documents" && show(row[key]) === "[]"))
    .sort();

function decidedShape(body: Json): Json {
  const rows =
    (body as { approvals?: Record<string, Json>[] } | null)?.approvals ?? [];
  return normalised(
    rows.map((row) => ({
      keys: decidedKeys(row),
      toolName: row["toolName"] ?? null,
      toolArguments: row["toolArguments"] ?? null,
      status: row["status"] ?? null,
      scope: row["scope"] ?? null,
    })) as Json,
  );
}

function compareApprovals(
  captured: ApprovalReadings,
  replayed: ApprovalReadings,
): string[] {
  const out: string[] = [];
  for (const old of captured.readings) {
    const fresh = replayed.readings.find(({ moment }) => moment === old.moment);
    const at = `approvals at "${old.moment}"`;
    if (fresh === undefined) {
      out.push(`${at}: not read`);
      continue;
    }
    for (const which of ["pending", "decided"] as const) {
      if (old[which].status !== fresh[which].status) {
        out.push(
          `${at}, ${which}: status ${String(fresh[which].status)} ${show(normalised(fresh[which].body))}, captured ${String(old[which].status)}`,
        );
        continue;
      }
      const a =
        which === "pending"
          ? pendingShape(old[which].body)
          : decidedShape(old[which].body);
      const b =
        which === "pending"
          ? pendingShape(fresh[which].body)
          : decidedShape(fresh[which].body);
      if (show(a) !== show(b))
        out.push(`${at}, ${which}: ${show(b)}, captured ${show(a)}`);
    }
  }
  if (captured.decisions.length !== replayed.decisions.length)
    out.push(
      `approval decisions: ${String(replayed.decisions.length)} sent, captured ${String(captured.decisions.length)}`,
    );
  captured.decisions.forEach((old, index) => {
    const fresh = replayed.decisions[index];
    if (fresh === undefined) return;
    if (old.status !== fresh.status)
      out.push(
        `approval decision ${old.moment}: status ${String(fresh.status)} ${show(normalised(fresh.body))}, captured ${String(old.status)}`,
      );
  });
  return out;
}

// ---- Mail, answers, run states ----

/** A run's mail address in the capture was `<runId>@<host>`; on Core it is the run id. */
const withoutHost = (value: Json): Json =>
  JSON.parse(
    show(value).replace(/(run_[0-9a-f]{32})@[a-z0-9.-]+\.localhost/g, "$1"),
  ) as Json;

/**
 * A mail receipt names the message by an id of its own. A message that opens a Core run is named by
 * the run's id (run-control's StartRun), so only that some id names it is compared. The capture's
 * receipt also carried the run's mail address, which the web never read.
 */
const receipt = (body: Json): Json => {
  if (body === null || typeof body !== "object" || Array.isArray(body))
    return body;
  const { address: _, ...read } = body;
  return {
    ...read,
    ...("messageId" in read ? { messageId: "<message>" } : {}),
  };
};

function compareResponses(
  what: string,
  captured: Reading[],
  replayed: Reading[],
  fromCapture: (body: Json) => Json = (body) => body,
  both: (body: Json) => Json = (body) => body,
): string[] {
  const out: string[] = [];
  if (captured.length !== replayed.length)
    out.push(
      `${what}: ${String(replayed.length)} sent, captured ${String(captured.length)}`,
    );
  captured.forEach((old, index) => {
    const fresh = replayed[index];
    if (fresh === undefined) return;
    const a = {
      status: old.status,
      body: normalised(both(fromCapture(old.body))),
    };
    const b = { status: fresh.status, body: normalised(both(fresh.body)) };
    if (show(a) !== show(b))
      out.push(`${what} ${old.moment}: ${show(b)}, captured ${show(a)}`);
  });
  return out;
}

function compareStates(
  captured: Reading[],
  replayed: Reading[],
  seeded: boolean,
): string[] {
  const out: string[] = [];
  const shape = (reading: Reading, fromCapture: boolean) => {
    const runs =
      (reading.body as { runs?: { role: string; state: string }[] } | null)
        ?.runs ?? [];
    const races = racesTheCoordinator(reading.moment);
    return {
      status: reading.status,
      runs: runs
        .filter((run) => !(races && run.role === "coordinator"))
        // A seeded project's coordinator was listed as starting before its first message on
        // the capture; its Core run starts with that message, so it is not listed.
        .filter(
          (run) =>
            !(
              fromCapture &&
              seeded &&
              run.role === "coordinator" &&
              run.state === "starting"
            ),
        )
        .map(({ role, state }) => `${role}: ${state}`),
    };
  };
  for (const old of captured) {
    const fresh = replayed.find(({ moment }) => moment === old.moment);
    const at = `run-states at "${old.moment}"`;
    if (fresh === undefined) {
      out.push(`${at}: not read`);
      continue;
    }
    const a = shape(old, true);
    const b = shape(fresh, false);
    if (show(a) !== show(b)) out.push(`${at}: ${show(b)}, captured ${show(a)}`);
  }
  return out;
}

// ---- The scenario ----

/**
 * Every difference between the captured scenario and its replay, one line each. With `partial`,
 * the replay stopped early: only the moments it read are compared, and not its streams or the
 * number of person actions it sent.
 */
export async function compareScenario(
  captured: string,
  replayed: string,
  partial = false,
): Promise<string[]> {
  const script = await readJson<{ start: Record<string, Json> }>(
    captured,
    "script.json",
  );
  const seeded = "seed" in script.start;
  const replayedConversation = await readJson<Reading[]>(
    replayed,
    "conversation-events.json",
  );
  const moments = new Set(replayedConversation.map(({ moment }) => moment));
  const read = (moment: string) => !partial || moments.has(moment);
  const atRead = <T extends { moment: string }>(readings: T[]) =>
    readings.filter(({ moment }) => read(moment));
  const sent = <T>(captures: T[], replays: unknown[]) =>
    partial ? captures.slice(0, replays.length) : captures;
  const out: string[] = [];
  if (!partial)
    for (const name of ["coordinator", "specialist"]) {
      const old = await readText(captured, `stream.${name}.sse`);
      if (old === undefined) continue;
      const fresh = await readText(replayed, `stream.${name}.sse`);
      if (fresh === undefined) {
        out.push(`${name} stream: not followed`);
        continue;
      }
      out.push(...compareStream(name, old, fresh));
    }
  const approvals = await readJson<ApprovalReadings>(
    captured,
    "approvals.json",
  );
  const replayedApprovals = await readJson<ApprovalReadings>(
    replayed,
    "approvals.json",
  );
  const mail = await readJson<Reading[]>(replayed, "mail-response.json");
  const answers = await readJson<Reading[]>(replayed, "answer-response.json");
  const capturedStates = await readJson<Reading[]>(
    captured,
    "live-run-states.json",
  );
  const liveAt = (moment: string) =>
    new Set(
      (
        (
          capturedStates.find((reading) => reading.moment === moment)?.body as {
            runs?: { role: string; state: string }[];
          } | null
        )?.runs ?? []
      )
        .filter((run) => run.state === "working")
        .map((run) => run.role),
    );
  out.push(
    ...compareConversation(
      atRead(await readJson<Reading[]>(captured, "conversation-events.json")),
      replayedConversation,
      liveAt,
    ),
    ...compareSteps(
      await readJson(captured, "steps.json"),
      await readJson(replayed, "steps.json"),
      seeded,
      read,
    ),
    ...compareApprovals(
      {
        readings: atRead(approvals.readings),
        decisions: sent(approvals.decisions, replayedApprovals.decisions),
      },
      replayedApprovals,
    ),
    ...compareResponses(
      "mail",
      sent(await readJson<Reading[]>(captured, "mail-response.json"), mail),
      mail,
      withoutHost,
      receipt,
    ),
    ...compareResponses(
      "answer",
      sent(
        await readJson<Reading[]>(captured, "answer-response.json"),
        answers,
      ),
      answers,
    ),
    ...compareStates(
      atRead(capturedStates),
      await readJson(replayed, "live-run-states.json"),
      seeded,
    ),
  );
  return out;
}
