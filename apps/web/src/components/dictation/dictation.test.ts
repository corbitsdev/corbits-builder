import { describe, expect, test } from "bun:test";
import { bindResolvedCapture, spliceDictation } from "./dictation.model.ts";
import {
  drainBoundedChunks,
  MAX_BATCH_SAMPLES,
  startAudioCapture,
  type CaptureHandle,
} from "./pcm-capture.ts";

describe("spliceDictation", () => {
  test("inserts dictated words with natural spacing and clears provisional text on empty final", () => {
    expect(spliceDictation("", "", "Build a weather app.")).toEqual({
      value: "Build a weather app.",
      caret: 20,
    });
    expect(spliceDictation("Hello", "world", "there")).toEqual({
      value: "Hello there world",
      caret: 12,
    });
    expect(spliceDictation("Hello ", " world", "there")).toEqual({
      value: "Hello there world",
      caret: 11,
    });
    expect(spliceDictation("Before", "After", "")).toEqual({
      value: "BeforeAfter",
      caret: 6,
    });
    expect(spliceDictation("Hello ", "!", "", "world")).toEqual({
      value: "Hello world!",
      caret: 11,
    });
    expect(spliceDictation("Hello ", "!", "there", "world")).toEqual({
      value: "Hello there !",
      caret: 12,
    });
  });

  test("inserts at midpoint cursor across consecutive turns without jumping to the end", () => {
    const first = spliceDictation(
      "First sentence. ",
      "Second sentence.",
      "Hello Builder",
    );
    expect(first).toEqual({
      value: "First sentence. Hello Builder Second sentence.",
      caret: 30,
    });
    const second = spliceDictation(
      first.value.slice(0, first.caret),
      first.value.slice(first.caret),
      "please build",
    );
    expect(second).toEqual({
      value: "First sentence. Hello Builder please build Second sentence.",
      caret: 43,
    });
  });
});

describe("drainBoundedChunks", () => {
  test("splits >8s cold-start backlogs into <=512 KiB batches without losing order", () => {
    // 10 seconds at 16 kHz = 160,000 samples (640,000 bytes > 512 KiB server cap).
    const firstSixSeconds = new Float32Array(96_000);
    const nextFourSeconds = new Float32Array(64_000);
    firstSixSeconds[0] = 0.25;
    nextFourSeconds[31_999] = 0.5;
    nextFourSeconds[32_000] = 0.75;
    nextFourSeconds[63_999] = -0.25;

    const queue: Float32Array[] = [firstSixSeconds, nextFourSeconds];
    const batch1 = drainBoundedChunks(queue, MAX_BATCH_SAMPLES);
    expect(batch1.length).toBe(MAX_BATCH_SAMPLES);
    expect(batch1.byteLength).toBeLessThanOrEqual(512 * 1024);
    expect(batch1[0]).toBeCloseTo(0.25, 5);
    expect(batch1[MAX_BATCH_SAMPLES - 1]).toBeCloseTo(0.5, 5);

    const batch2 = drainBoundedChunks(queue, MAX_BATCH_SAMPLES);
    expect(batch2.length).toBe(32_000);
    expect(batch2[0]).toBeCloseTo(0.75, 5);
    expect(batch2[31_999]).toBeCloseTo(-0.25, 5);
    expect(queue.length).toBe(0);
  });
});

describe("startAudioCapture cancellation", () => {
  test("stops late-resolved microphone tracks when aborted during getUserMedia", async () => {
    const originalAudioContext = globalThis.AudioContext;
    const originalNavigator = globalThis.navigator;
    let closedContext = false;
    let stoppedTracks = 0;
    let resolveStream:
      | ((stream: { getTracks: () => { stop: () => void }[] }) => void)
      | undefined;

    class FakeAudioContext {
      state = "running";
      audioWorklet = {
        addModule: async () => {},
      };
      close = async () => {
        closedContext = true;
      };
    }

    const fakeStream = {
      getTracks: () => [
        {
          stop: () => {
            stoppedTracks += 1;
          },
        },
      ],
    };

    Object.defineProperty(globalThis, "AudioContext", {
      value: FakeAudioContext,
      configurable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: {
        mediaDevices: {
          getUserMedia: () =>
            new Promise((resolve) => {
              resolveStream = resolve;
            }),
        },
      },
      configurable: true,
    });

    try {
      const controller = new AbortController();
      const capturePromise = startAudioCapture(controller.signal, () => {});
      // Let addModule finish so getUserMedia is awaiting.
      await Promise.resolve();
      await Promise.resolve();
      controller.abort();
      resolveStream?.(fakeStream);

      let failure: unknown;
      try {
        await capturePromise;
      } catch (cause) {
        failure = cause;
      }
      expect(failure).toBeInstanceOf(DOMException);
      expect((failure as DOMException).name).toBe("AbortError");
      expect(stoppedTracks).toBe(1);
      expect(closedContext).toBe(true);
    } finally {
      Object.defineProperty(globalThis, "AudioContext", {
        value: originalAudioContext,
        configurable: true,
      });
      Object.defineProperty(globalThis, "navigator", {
        value: originalNavigator,
        configurable: true,
      });
    }
  });
});

describe("bindResolvedCapture", () => {
  test("stops late-resolved capture when session already cleared or finished before capture resolves", () => {
    const makeCapture = () => {
      let stopped = false;
      const handle: CaptureHandle = {
        drain: () => new Float32Array(new ArrayBuffer(0)),
        pendingCount: () => 0,
        stop: () => {
          stopped = true;
        },
      };
      return { handle, isStopped: () => stopped };
    };

    const makeSession = (
      finalizing: boolean,
    ): { capture: CaptureHandle | null; finalizing: boolean } => ({
      capture: null,
      finalizing,
    });

    // Finish started before capture resolved: must stop capture and leave session.capture unset.
    const finishingSession = makeSession(true);
    const lateWhileFinalizing = makeCapture();
    expect(
      bindResolvedCapture(
        finishingSession,
        finishingSession,
        lateWhileFinalizing.handle,
      ),
    ).toBe(false);
    expect(lateWhileFinalizing.isStopped()).toBe(true);
    expect(finishingSession.capture).toBeNull();

    // Session cleared (e.g. user clicked Send during permission dialog): must stop capture.
    const clearedSession = makeSession(false);
    const lateAfterClear = makeCapture();
    expect(
      bindResolvedCapture(null, clearedSession, lateAfterClear.handle),
    ).toBe(false);
    expect(lateAfterClear.isStopped()).toBe(true);
    expect(clearedSession.capture).toBeNull();

    // Active non-finalizing session: attaches capture without stopping.
    const activeSession = makeSession(false);
    const activeCapture = makeCapture();
    expect(
      bindResolvedCapture(activeSession, activeSession, activeCapture.handle),
    ).toBe(true);
    expect(activeCapture.isStopped()).toBe(false);
    expect(activeSession.capture).toBe(activeCapture.handle);
  });
});
