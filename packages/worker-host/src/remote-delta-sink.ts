import type {
  DeltaRelayBody,
  InferenceDeltaFrame,
  InferenceDeltaSink,
} from "./contract.ts";

const BATCH_MS = 50;

/**
 * For an external worker: frames are posted to the hub's relay at `<url>/<runId>` in 50 ms
 * batches, one request per run. Live text is lossy by design, so a batch that fails is dropped and
 * nothing is retried; the log holds the finished turn.
 */
export function remoteDeltaSink(options: {
  readonly url: string;
  readonly token: string;
  readonly fetch?: typeof fetch;
}): InferenceDeltaSink {
  const send = options.fetch ?? fetch;
  const base = options.url.replace(/\/+$/u, "");
  const queued = new Map<string, InferenceDeltaFrame[]>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const post = async (
    runId: string,
    frames: readonly InferenceDeltaFrame[],
  ): Promise<void> => {
    const body: DeltaRelayBody = { frames };
    try {
      const response = await send(`${base}/${encodeURIComponent(runId)}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
      await response.body?.cancel();
    } catch {
      // Dropped: see above.
    }
  };
  const flush = (): void => {
    timer = undefined;
    const batches = [...queued];
    queued.clear();
    for (const [runId, frames] of batches) void post(runId, frames);
  };
  return {
    publish(frame) {
      const frames = queued.get(frame.runId);
      if (frames === undefined) queued.set(frame.runId, [frame]);
      else frames.push(frame);
      timer ??= setTimeout(flush, BATCH_MS);
    },
  };
}
