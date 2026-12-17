import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountAuth } from "./auth/auth.ts";
import { createLocalSessionCookie, SINGLE_USER } from "./auth/local-session.ts";
import { Refused, Router } from "./auth/router.ts";
import * as dbModule from "./db/db.ts";
import { env } from "./db/environment.ts";
import { Store } from "./db/store.ts";
import type { WorkerRequest, WorkerResponse } from "./dictation-worker.ts";
import { mountDictation, readAudioChunk } from "./dictation.ts";

const originalSingleUser = env.BUILDER_SINGLE_USER;
let tempDir = "";

beforeAll(async () => {
  env.BUILDER_SINGLE_USER = true;
  tempDir = await mkdtemp(join(tmpdir(), "builder-dictation-test-"));
});

afterAll(async () => {
  env.BUILDER_SINGLE_USER = originalSingleUser;
  if (tempDir !== "") await rm(tempDir, { recursive: true, force: true });
});

async function makeIsolatedStore(): Promise<Store> {
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  try {
    const store = await Store.open();
    store.state.workspaces.push({
      id: "ws-dictation-test",
      name: "Dictation Test",
      ownerId: SINGLE_USER.id,
      createdAt: new Date().toISOString(),
    });
    store.save = async () => {};
    store.saveState = async (mutate) => {
      mutate(store.state);
    };
    return store;
  } finally {
    readSpy.mockRestore();
  }
}

function signInCookie(): string {
  return (
    createLocalSessionCookie(new Request("http://localhost:8100/")).split(
      ";",
    )[0] ?? ""
  );
}

type FakeWorkerContext = {
  router: Router;
  cookie: string;
  posted: WorkerRequest[];
  instances: FakeWorker[];
  waitForPost: () => Promise<WorkerRequest>;
};

class FakeWorker {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminated = false;

  constructor(
    private readonly onPost: (
      worker: FakeWorker,
      message: WorkerRequest,
    ) => void,
  ) {}

  postMessage(message: WorkerRequest) {
    this.onPost(this, message);
  }

  respond(response: WorkerResponse) {
    this.onmessage?.({ data: response } as MessageEvent<WorkerResponse>);
  }

  terminate() {
    this.terminated = true;
  }
}

async function withFakeDictationWorker(
  run: (ctx: FakeWorkerContext) => Promise<void>,
  autoRespond?: (worker: FakeWorker, message: WorkerRequest) => void,
): Promise<void> {
  const originalWorker = globalThis.Worker;
  const posted: WorkerRequest[] = [];
  const instances: FakeWorker[] = [];
  let onNextPost: ((message: WorkerRequest) => void) | undefined;

  const waitForPost = () =>
    new Promise<WorkerRequest>((resolve) => {
      onNextPost = resolve;
    });

  class TestWorker extends FakeWorker {
    constructor() {
      super((worker, message) => {
        posted.push(message);
        const notify = onNextPost;
        onNextPost = undefined;
        notify?.(message);
        autoRespond?.(worker, message);
      });
      instances.push(this);
    }
  }

  Object.defineProperty(globalThis, "Worker", {
    value: TestWorker,
    configurable: true,
  });

  const store = await makeIsolatedStore();
  const router = new Router(store);
  mountAuth(router, store);
  const handle = mountDictation(router, store, tempDir);
  const cookie = signInCookie();

  try {
    await run({ router, cookie, posted, instances, waitForPost });
  } finally {
    handle.close();
    Object.defineProperty(globalThis, "Worker", {
      value: originalWorker,
      configurable: true,
    });
  }
}

describe("readAudioChunk", () => {
  test("decodes valid 32-bit float PCM payloads and supports allowEmpty", async () => {
    const input = new Float32Array([0.25, -0.5, 0.75, 0]);
    const request = new Request(
      "http://localhost:8100/api/dictation/sessions/s1/chunk",
      {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: input.buffer.slice(0),
      },
    );
    const decoded = await readAudioChunk(request);
    expect(Array.from(decoded)).toEqual(Array.from(input));

    const emptyRequest = new Request(
      "http://localhost:8100/api/dictation/sessions/s1/finish",
      {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array(0),
      },
    );
    const emptyDecoded = await readAudioChunk(emptyRequest, {
      allowEmpty: true,
    });
    expect(emptyDecoded.length).toBe(0);
  });

  test("rejects wrong media type, empty body, and misaligned byte length", async () => {
    const captureFailure = async (request: Request): Promise<unknown> => {
      try {
        await readAudioChunk(request);
        return undefined;
      } catch (cause) {
        return cause;
      }
    };

    const wrongType = new Request(
      "http://localhost:8100/api/dictation/sessions/s1/chunk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      },
    );
    expect(await captureFailure(wrongType)).toMatchObject({
      status: 415,
      code: "unsupported_media_type",
    });

    const misaligned = new Request(
      "http://localhost:8100/api/dictation/sessions/s1/chunk",
      {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    const failure = await captureFailure(misaligned);
    expect(failure).toBeInstanceOf(Refused);
    expect(failure).toMatchObject({
      status: 400,
      code: "invalid_audio",
    });
  });
});

describe("dictation routes", () => {
  test("enforces auth, CSRF, status, and clean 404/204 session behavior", async () => {
    const store = await makeIsolatedStore();
    const router = new Router(store);
    mountAuth(router, store);
    const handle = mountDictation(router, store, tempDir);
    try {
      const unauth = await router.fetch(
        new Request("http://localhost:8100/api/dictation/status", {
          headers: { host: "localhost:8100" },
        }),
      );
      expect(unauth.status).toBe(401);

      const cookie = signInCookie();

      const csrfBlocked = await router.fetch(
        new Request("http://localhost:8100/api/dictation/sessions", {
          method: "POST",
          headers: {
            host: "localhost:8100",
            cookie,
            "sec-fetch-site": "cross-site",
          },
        }),
      );
      expect(csrfBlocked.status).toBe(403);

      const statusRes = await router.fetch(
        new Request("http://localhost:8100/api/dictation/status", {
          headers: { host: "localhost:8100", cookie },
        }),
      );
      expect(statusRes.status).toBe(200);
      expect(await statusRes.json()).toEqual({ ready: false, cached: false });

      const missingSessionRes = await router.fetch(
        new Request(
          "http://localhost:8100/api/dictation/sessions/nonexistent/chunk",
          {
            method: "POST",
            headers: {
              host: "localhost:8100",
              cookie,
              "content-type": "application/octet-stream",
            },
            body: new Float32Array([0.1, 0.2]).buffer,
          },
        ),
      );
      expect(missingSessionRes.status).toBe(404);

      const cancelRes = await router.fetch(
        new Request(
          "http://localhost:8100/api/dictation/sessions/nonexistent",
          {
            method: "DELETE",
            headers: { host: "localhost:8100", cookie },
          },
        ),
      );
      expect(cancelRes.status).toBe(204);
    } finally {
      handle.close();
    }
  });

  test("answers status from coordinator state, avoids killing worker during slow cold-start, and hides internal paths on 503", async () => {
    await withFakeDictationWorker(
      async ({ router, cookie, posted, instances, waitForPost }) => {
        // (a) status during a slow start returns immediately without queueing on or killing the worker.
        const firstStartPosted = waitForPost();
        const startReq1 = router.fetch(
          new Request("http://localhost:8100/api/dictation/sessions", {
            method: "POST",
            headers: { host: "localhost:8100", cookie },
          }),
        );
        const startMsg1 = await firstStartPosted;
        expect(startMsg1.type).toBe("start");
        const worker = instances[0];
        expect(worker).toBeDefined();
        if (worker === undefined) return;

        const statusDuringStart = await router.fetch(
          new Request("http://localhost:8100/api/dictation/status", {
            headers: { host: "localhost:8100", cookie },
          }),
        );
        expect(statusDuringStart.status).toBe(200);
        expect(await statusDuringStart.json()).toEqual({
          ready: false,
          cached: false,
        });
        expect(posted.length).toBe(1);
        expect(worker.terminated).toBe(false);

        worker.respond({ id: startMsg1.id, ok: true });
        const startRes1 = await startReq1;
        expect(startRes1.status).toBe(200);
        const { sessionId } = (await startRes1.json()) as { sessionId: string };
        expect(sessionId.length).toBeGreaterThan(0);

        const deleteRes = await router.fetch(
          new Request(
            `http://localhost:8100/api/dictation/sessions/${sessionId}`,
            {
              method: "DELETE",
              headers: { host: "localhost:8100", cookie },
            },
          ),
        );
        expect(deleteRes.status).toBe(204);

        // (b) Aborting during an in-flight start does not queue a 15s-timeout cancel or kill the worker.
        const timeoutDelays: number[] = [];
        const originalSetTimeout = globalThis.setTimeout;
        const timerSpy = spyOn(globalThis, "setTimeout").mockImplementation(((
          fn: (...args: unknown[]) => void,
          delay?: number,
          ...args: unknown[]
        ) => {
          if (typeof delay === "number") timeoutDelays.push(delay);
          return originalSetTimeout(fn, delay, ...args);
        }) as typeof setTimeout);

        try {
          const abortController = new AbortController();
          const secondStartPosted = waitForPost();
          const startReq2 = router.fetch(
            new Request("http://localhost:8100/api/dictation/sessions", {
              method: "POST",
              headers: { host: "localhost:8100", cookie },
              signal: abortController.signal,
            }),
          );
          const startMsg2 = await secondStartPosted;
          expect(startMsg2.type).toBe("start");
          const countBeforeAbort = posted.length;

          abortController.abort();
          const abortedRes = await startReq2;
          expect(abortedRes.status).toBe(499);
          expect(posted.length).toBe(countBeforeAbort);
          expect(timeoutDelays).not.toContain(15_000);
          expect(worker.terminated).toBe(false);

          const cancelPosted = waitForPost();
          worker.respond({ id: startMsg2.id, ok: true });
          const cancelMsg = await cancelPosted;
          expect(cancelMsg.type).toBe("cancel");
          expect(worker.terminated).toBe(false);

          // (c) Worker fatal errors map to plain 503 copy without leaking filesystem paths.
          const failPosted = waitForPost();
          const failReq = router.fetch(
            new Request("http://localhost:8100/api/dictation/sessions", {
              method: "POST",
              headers: { host: "localhost:8100", cookie },
            }),
          );
          const failMsg = await failPosted;
          worker.respond({
            id: failMsg.id,
            ok: false,
            code: "dictation_unavailable",
            message: "ENOENT: /Users/private/models/secret.ort",
            fatal: true,
          });
          const failRes = await failReq;
          expect(failRes.status).toBe(503);
          const failBody = (await failRes.json()) as {
            code: string;
            message: string;
          };
          expect(failBody.code).toBe("dictation_unavailable");
          expect(failBody.message).toBe(
            "Local voice model could not be loaded.",
          );
        } finally {
          timerSpy.mockRestore();
        }
      },
      (worker, message) => {
        if (message.type === "cancel") {
          queueMicrotask(() => {
            worker.respond({ id: message.id, ok: true });
          });
        }
      },
    );
  });

  test("defers chunk idle and 260s wall timers until the first received audio chunk", async () => {
    const originalSetTimeout = globalThis.setTimeout;
    const scheduledDelays: number[] = [];
    const timerSpy = spyOn(globalThis, "setTimeout").mockImplementation(((
      fn: (...args: unknown[]) => void,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (typeof delay === "number") scheduledDelays.push(delay);
      return originalSetTimeout(fn, delay, ...args);
    }) as typeof setTimeout);

    try {
      await withFakeDictationWorker(
        async ({ router, cookie }) => {
          const startRes = await router.fetch(
            new Request("http://localhost:8100/api/dictation/sessions", {
              method: "POST",
              headers: { host: "localhost:8100", cookie },
            }),
          );
          expect(startRes.status).toBe(200);
          const { sessionId } = (await startRes.json()) as {
            sessionId: string;
          };

          expect(scheduledDelays).toContain(120_000);
          expect(scheduledDelays).not.toContain(30_000);
          expect(scheduledDelays).not.toContain(260_000);

          scheduledDelays.length = 0;
          const chunkRes = await router.fetch(
            new Request(
              `http://localhost:8100/api/dictation/sessions/${sessionId}/chunk`,
              {
                method: "POST",
                headers: {
                  host: "localhost:8100",
                  cookie,
                  "content-type": "application/octet-stream",
                },
                body: new Float32Array([0.1, 0.2, 0.3, 0.4]).buffer,
              },
            ),
          );
          expect(chunkRes.status).toBe(200);
          expect(scheduledDelays).toContain(30_000);
          expect(scheduledDelays).toContain(260_000);
        },
        (worker, message) => {
          queueMicrotask(() => {
            worker.respond(
              message.type === "chunk" || message.type === "finish"
                ? { id: message.id, ok: true, text: "hello" }
                : { id: message.id, ok: true },
            );
          });
        },
      );
    } finally {
      timerSpy.mockRestore();
    }
  });

  test("keeps session idle timer armed while finish body upload is stalled", async () => {
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    let graceTimer:
      | { handle: ReturnType<typeof setTimeout>; fn: () => void }
      | undefined;
    const clearedTimers = new Set<unknown>();
    const timerSpy = spyOn(globalThis, "setTimeout").mockImplementation(((
      fn: (...args: unknown[]) => void,
      delay?: number,
      ...args: unknown[]
    ) => {
      const handle = originalSetTimeout(fn, delay, ...args);
      if (delay === 120_000) graceTimer = { handle, fn: () => fn(...args) };
      return handle;
    }) as typeof setTimeout);
    const clearSpy = spyOn(globalThis, "clearTimeout").mockImplementation(((
      id?: ReturnType<typeof setTimeout>,
    ) => {
      clearedTimers.add(id);
      return originalClearTimeout(id);
    }) as typeof clearTimeout);

    let releaseBody: (() => void) | undefined;
    try {
      await withFakeDictationWorker(
        async ({ router, cookie }) => {
          const startRes = await router.fetch(
            new Request("http://localhost:8100/api/dictation/sessions", {
              method: "POST",
              headers: { host: "localhost:8100", cookie },
            }),
          );
          expect(startRes.status).toBe(200);
          const { sessionId } = (await startRes.json()) as {
            sessionId: string;
          };
          expect(graceTimer).toBeDefined();

          const stalledStream = new ReadableStream<Uint8Array>({
            start(controller) {
              releaseBody = () => {
                releaseBody = undefined;
                controller.close();
              };
            },
          });
          const finishPromise = router.fetch(
            new Request(
              `http://localhost:8100/api/dictation/sessions/${sessionId}/finish`,
              {
                method: "POST",
                headers: {
                  host: "localhost:8100",
                  cookie,
                  "content-type": "application/octet-stream",
                },
                body: stalledStream,
              },
            ),
          );
          await Bun.sleep(10);

          // The pre-chunk grace timer must stay armed while finish is still waiting on the upload body.
          expect(clearedTimers.has(graceTimer?.handle)).toBe(false);

          // When the timer fires, the stalled session is reaped and finish returns 404 once unblocked.
          graceTimer?.fn();
          releaseBody?.();
          const finishRes = await finishPromise;
          expect(finishRes.status).toBe(404);
        },
        (worker, message) => {
          queueMicrotask(() => {
            worker.respond({ id: message.id, ok: true });
          });
        },
      );
    } finally {
      releaseBody?.();
      clearSpy.mockRestore();
      timerSpy.mockRestore();
    }
  });
});
