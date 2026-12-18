// RunControl over Core's operator API: every call is made as its actor,
// through a client whose token names that actor, so Core records the real
// person and refuses what lies outside the actor's scope.

import type { HubClient } from "@corbits-experimental/core-client";
import {
  bytes,
  textOf,
  type ContentBlock,
  type Event,
  type GateAnswer as CoreAnswer,
  type RunRow,
  type RunsPage,
  type Turn,
} from "@corbits-experimental/core-protocol";
import {
  GateClosed,
  isHubRefusal,
  isRunGone,
  refusing,
  RUN_GONE,
  translated,
} from "./errors.ts";
import type {
  Actor,
  Attachment,
  ConversationEntry,
  GateAnswer,
  OpenGate,
  RunControl,
  RunEvent,
  RunId,
  RunPage,
  RunRecord,
  SentMessage,
  StartRun,
} from "./types.ts";
import {
  builderGate,
  conversationEntry,
  mappedEvent,
  mappedEvents,
  mayRest,
  newMemory,
  recall,
  remember,
  rested,
  runRecord,
  unresolved,
  type Memory,
  type ReadOn,
  type ReadRange,
  type Sender,
} from "./map.ts";

/**
 * A start's words and attachments as one opening turn, shown as Core's agent shows a message with
 * attachments: each named in the text, and an image or a PDF given to the model as itself.
 */
function opening(
  content: string,
  attachments: readonly Attachment[],
): string | ContentBlock[] {
  if (attachments.length === 0) return content;
  const named = attachments.map(
    ({ name, mediaType }) => `${name} (${mediaType})`,
  );
  const text = [
    ...(content === "" ? [] : [content]),
    `Attachments: ${named.join(", ")}`,
  ].join("\n\n");
  const media = attachments.flatMap(
    ({ name, mediaType, bytes: given }): ContentBlock[] => {
      const source = { kind: "blob" as const, ...bytes(given, mediaType) };
      if (mediaType.startsWith("image/"))
        return [{ type: "image" as const, source }];
      if (mediaType === "application/pdf")
        return [{ type: "document" as const, source, title: name }];
      return [];
    },
  );
  return [{ type: "text" as const, text }, ...media];
}

/** Why runs are cancelled when their labels are erased. */
const ERASE_REASON = "erased";
const READ_ON_PAGE = 32;

export type ControlOptions = {
  readonly clientFor: (actor: Actor) => HubClient;
};

// A turn as compaction leaves it keeps its time, role and words, so it is matched to the event
// that appended it by them.
const turnKey = (turn: Turn): string =>
  JSON.stringify([turn.role, turn.at, textOf(turn)]);

const isAbort = (error: unknown, signal: AbortSignal): boolean =>
  signal.aborted || (error instanceof Error && error.name === "AbortError");

function coreAnswer(answer: GateAnswer): CoreAnswer {
  if ("content" in answer)
    return { content: answer.content as NonNullable<CoreAnswer["content"]> };
  if (answer.decision === "denied" && answer.reason !== undefined) {
    return { decision: "denied", reason: answer.reason };
  }
  return { decision: answer.decision };
}

export function createRunControl(options: ControlOptions): RunControl {
  const { clientFor } = options;

  // The types of the gates open on a row's own run, read only when the row
  // says it waits on an answer. A run deleted since the row was read is gone
  // from the page, as it would be from the next.
  async function record(
    client: HubClient,
    row: RunRow,
  ): Promise<RunRecord | undefined> {
    if (row.waitingOn !== "answer" || row.runId === undefined) {
      return runRecord(row, []);
    }
    try {
      const gates = await client.view(row.runId, "gates");
      return runRecord(
        row,
        gates.map((gate) => gate.type),
      );
    } catch (error) {
      if (isRunGone(error)) return undefined;
      throw error;
    }
  }

  async function page(client: HubClient, given: RunsPage): Promise<RunPage> {
    const records = await Promise.all(
      given.runs.map((row) => record(client, row)),
    );
    return {
      runs: records.filter((run) => run !== undefined),
      ...(given.cursor === undefined ? {} : { cursor: given.cursor }),
    };
  }

  const readOn =
    (client: HubClient, runId: RunId): ReadOn =>
    (from) =>
      client.events(runId, { from, limit: READ_ON_PAGE });

  // Read for what later events refer back to, which no spilled value holds.
  const readRange =
    (client: HubClient, runId: RunId): ReadRange =>
    (from, limit) =>
      client.events(runId, { from, limit, stored: true });

  /**
   * The events that appended the turns `view` holds, read as stored: only who sent each and what
   * caused it are read. A turn a compaction rewrote shares the seq of the last turn it stands for
   * but keeps its time, so the log is read back to an event older than the oldest turn, and the
   * causes of the first turns, a few events before them, are recalled.
   */
  async function turnEvents(
    client: HubClient,
    runId: RunId,
    view: readonly { readonly seq: number; readonly turn: Turn }[],
  ): Promise<{ events: Event[]; memory: Memory }> {
    const oldest = view.reduce(
      (min, { turn }) => (turn.at < min ? turn.at : min),
      view[0]?.turn.at ?? "",
    );
    const first = Math.min(...view.map(({ seq }) => seq));
    const before: Event[] = [];
    let from = first;
    while (from > 1 && !((before[0]?.at ?? oldest) < oldest)) {
      const start = Math.max(1, from - READ_ON_PAGE);
      before.unshift(...(await readRange(client, runId)(start, from - start)));
      from = start;
    }
    const after = await client.events(runId, { from: first, stored: true });
    const events = [...before, ...after];
    const memory = newMemory();
    if (from > 1)
      await recall(
        readRange(client, runId),
        from,
        unresolved(events, memory),
        memory,
      );
    return { events, memory };
  }

  async function filledTurn(
    client: HubClient,
    runId: RunId,
    seq: number,
  ): Promise<Turn | undefined> {
    const [event] = await client.events(runId, { from: seq, limit: 1 });
    return event?.kind === "turn.appended" ? event.data.turn : undefined;
  }

  async function* followed(
    client: HubClient,
    runId: RunId,
    from: number | undefined,
    signal: AbortSignal,
  ): AsyncIterable<RunEvent> {
    const memory: Memory = newMemory();
    const seen = new Set<string>();
    const stream = client.stream(runId, {
      ...(from === undefined ? {} : { from }),
      signal,
    });
    try {
      for await (const event of stream as AsyncIterable<Event>) {
        if (from !== undefined && from > 1) {
          const wanted = unresolved([event], memory, seen);
          await recall(readRange(client, runId), from, wanted, memory);
        }
        yield* mappedEvent(event, memory);
        if (
          mayRest(event) &&
          (await rested(event, [], readOn(client, runId)))
        ) {
          yield { kind: "rested", seq: event.seq, at: event.at };
        }
      }
    } catch (error) {
      if (isAbort(error, signal)) return;
      throw translated(error);
    }
  }

  async function* changed(
    client: HubClient,
    feed: AsyncIterable<RunsPage>,
    signal: AbortSignal,
  ): AsyncIterable<RunPage> {
    try {
      for await (const given of feed) yield await page(client, given);
    } catch (error) {
      if (isAbort(error, signal)) return;
      throw translated(error);
    }
  }

  return {
    start: async (actor, run: StartRun) => {
      const client = clientFor(actor);
      const payload = {
        content: opening(run.content, run.attachments ?? []),
        ...(run.conversation === undefined
          ? {}
          : { conversation: run.conversation }),
      };
      try {
        return await client.start(run.ref, {
          trigger: { type: "message", payload },
          labels: { ...run.labels },
          ...(run.runId === undefined ? {} : { runId: run.runId }),
        });
      } catch (error) {
        // A named start that already happened is the same start, if the
        // actor may see the run it made.
        if (run.runId === undefined || !isHubRefusal(error, "run-exists")) {
          throw translated(error);
        }
        await refusing(() => client.view(run.runId ?? "", "status"));
        return run.runId;
      }
    },

    send: async (actor, runId, message: SentMessage) => {
      const attachments = message.attachments ?? [];
      const inputId = message.inputId ?? crypto.randomUUID();
      await refusing(() =>
        clientFor(actor).push(runId, {
          kind: "input.message",
          data: {
            inputId,
            message: {
              content: message.content,
              ...(message.from === undefined ? {} : { from: message.from }),
              ...(attachments.length === 0
                ? {}
                : {
                    attachments: attachments.map((attachment) => ({
                      name: attachment.name,
                      ...bytes(attachment.bytes, attachment.mediaType),
                    })),
                  }),
            },
          },
        }),
      );
      return { messageId: inputId };
    },

    cancel: async (actor, runId, reason) => {
      try {
        await clientFor(actor).cancel(runId, { reason });
      } catch (error) {
        // Cancelling a run that has ended asks for what is already so.
        if (!isHubRefusal(error, "run-ended")) throw translated(error);
      }
    },

    status: async (actor, runId) => {
      const report = await refusing(() => clientFor(actor).state(runId));
      const row: RunRow = {
        ...report.state.status,
        head: report.state.head,
        ...(report.waitingOn === undefined
          ? {}
          : { waitingOn: report.waitingOn }),
      };
      return runRecord(
        row,
        report.gates
          .filter((gate) => gate.runId === runId)
          .map((gate) => gate.type),
      );
    },

    list: async (actor, query) => {
      const client = clientFor(actor);
      const given = await refusing(() =>
        client.runs({
          labels: query.labels,
          ...(query.live === undefined ? {} : { live: query.live }),
          ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        }),
      );
      return page(client, given);
    },

    changes: (actor, query) => {
      const client = clientFor(actor);
      const feed = client.feed({
        labels: query.labels,
        signal: query.signal,
        ...(query.after === undefined ? {} : { after: query.after }),
      });
      return changed(client, feed, query.signal);
    },

    events: async (actor, runId, range = {}) => {
      const client = clientFor(actor);
      const from = range.from ?? 1;
      const read = await refusing(() =>
        client.events(runId, {
          from,
          ...(range.limit === undefined ? {} : { limit: range.limit }),
        }),
      );
      const memory = newMemory();
      if (from > 1) {
        const wanted = unresolved(read, memory);
        await recall(readRange(client, runId), from, wanted, memory);
      }
      const events = await mappedEvents(read, memory, readOn(client, runId));
      const last = read.at(-1);
      // A window as long as asked may have more after it; a shorter one ends at the log's end.
      const more = range.limit !== undefined && read.length >= range.limit;
      return {
        events,
        ...(more && last !== undefined ? { next: last.seq + 1 } : {}),
      };
    },

    follow: (actor, runId, options) =>
      followed(clientFor(actor), runId, options.from, options.signal),

    conversation: async (actor, runId) => {
      const client = clientFor(actor);
      const view = await refusing(() => client.view(runId, "conversation"));
      if (view.length === 0) return [];
      const { events, memory } = await refusing(() =>
        turnEvents(client, runId, view),
      );
      // Who wrote each person's turn, by the seq that appended it and, for a
      // turn a compaction rewrote, by what it said and when.
      const bySeq = new Map<number, Sender>();
      const byTurn = new Map<string, Sender>();
      for (const event of events) {
        remember(event, memory);
        if (event.kind !== "turn.appended" || event.causationId === undefined)
          continue;
        const sender = memory.messages.get(event.causationId);
        if (sender === undefined) continue;
        bySeq.set(event.seq, sender);
        // A turn read as stored keeps its long words in a blob; they are read back for the key.
        const turn =
          event.blobs === undefined
            ? event.data.turn
            : await refusing(() => filledTurn(client, runId, event.seq));
        if (turn !== undefined) byTurn.set(turnKey(turn), sender);
      }
      // A compaction's summary turns share the seq of the last turn they
      // stand for, so only a turn alone at its seq is the one that event
      // appended.
      const atSeq = new Map<number, number>();
      for (const entry of view)
        atSeq.set(entry.seq, (atSeq.get(entry.seq) ?? 0) + 1);
      return view.flatMap((entry): ConversationEntry[] => {
        const sender =
          atSeq.get(entry.seq) === 1
            ? bySeq.get(entry.seq)
            : byTurn.get(turnKey(entry.turn));
        const mapped = conversationEntry(entry.seq, entry.turn, sender);
        return mapped === undefined ? [] : [mapped];
      });
    },

    turns: async (actor, runId) => {
      const view = await refusing(() =>
        clientFor(actor).view(runId, "conversation"),
      );
      return view.map((entry) => entry.turn);
    },

    gates: async (actor, query) => {
      const gates = await refusing(() =>
        clientFor(actor).gates({
          ...(query.runId === undefined ? {} : { runId: query.runId }),
          ...(query.labels === undefined ? {} : { labels: query.labels }),
        }),
      );
      return gates.map((gate): OpenGate => builderGate(gate));
    },

    answer: async (actor, gate, answer) => {
      try {
        await clientFor(actor).answer(gate, coreAnswer(answer));
      } catch (error) {
        // The hub answers a gate that is not open, or whose answer is
        // already queued, as not found, and a run that has ended as ended.
        if (
          isHubRefusal(error, "not-found") ||
          isHubRefusal(error, "run-ended")
        ) {
          throw new GateClosed(
            `gate ${gate.gateId} of run ${gate.runId} is not open`,
          );
        }
        throw translated(error);
      }
    },

    erase: async (actor, labels) => {
      const { deleted, refused } = await refusing(() =>
        clientFor(actor).deleteRuns({
          labels: { ...labels },
          cancel: { reason: ERASE_REASON },
        }),
      );
      // A run deleted by another caller while the labels were being erased
      // is gone, as erasing meant it to be.
      const failed = refused.find(({ error }) => !RUN_GONE.has(error.code));
      if (failed !== undefined) {
        throw new Error(
          `run ${failed.runId} was not erased: ${failed.error.message}`,
        );
      }
      return { erased: [...deleted] };
    },
  };
}
