import { afterAll, beforeAll, expect, test } from "bun:test";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
});

afterAll(() => hub?.close());

type Frame = { event: string; data: string };

// The stream's server-sent events, one frame at a time as the interface reads them.
async function* frames(reader: {
  read(): Promise<{ value?: string | undefined; done: boolean }>;
}): AsyncGenerator<Frame> {
  let buffered = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffered += value;
    let end: number;
    while ((end = buffered.indexOf("\n\n")) !== -1) {
      const block = buffered.slice(0, end);
      buffered = buffered.slice(end + 2);
      const frame: Frame = { event: "message", data: "" };
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) frame.event = line.slice(6).trim();
        else if (line.startsWith("data:")) frame.data += line.slice(5).trim();
      }
      yield frame;
    }
  }
}

// Read with next() rather than for-await, which would close the stream on the first return.
async function nextStatus(stream: AsyncGenerator<Frame>) {
  for (;;) {
    const { value, done } = await stream.next();
    if (done) throw new Error("the stream ended before a status frame");
    if (value.event === "status")
      return JSON.parse(value.data) as { routable: boolean };
  }
}

test("a run no worker takes streams status routable false, and routable true once a worker takes it", async () => {
  const project = await hub.seedProject("Stream status");
  const { runId } = await hub.seedCoordinator(project);
  const response = await hub.call(
    "GET",
    `/api/tenants/${project.person.tenantId}/workflows/runs/${runId}/stream`,
  );
  const reader = response
    .body!.pipeThrough(new TextDecoderStream())
    .getReader();
  const stream = frames(reader);

  expect(await nextStatus(stream)).toEqual({ routable: false });
  await hub.startWorker();
  expect(await nextStatus(stream)).toEqual({ routable: true });
  await reader.cancel();
  const actor = await hub.services.access.actorFor(
    project.person.userId,
    project.person.tenantId,
  );
  // A worker closing with a run in hand waits for it, so the run ends before the hub closes.
  await hub.services.runs.cancel(actor, runId, "stopped");
}, 60_000);
