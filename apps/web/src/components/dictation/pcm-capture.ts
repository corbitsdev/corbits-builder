export type CaptureHandle = {
  drain(maxSamples?: number): Float32Array<ArrayBuffer>;
  pendingCount(): number;
  stop(): void;
};

const TARGET_SAMPLE_RATE = 16_000;
const MAX_CAPTURE_SAMPLES = TARGET_SAMPLE_RATE * 240;
/** 8 seconds of 16 kHz Float32 PCM (512,000 bytes), staying under the server's 512 KiB chunk cap. */
export const MAX_BATCH_SAMPLES = TARGET_SAMPLE_RATE * 8;
const PCM_CAPTURE_WORKLET_URL = "/pcm-capture-worklet.js";

export function isAudioCaptureSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof AudioContext !== "undefined"
  );
}

/** Concatenates PCM chunks into one contiguous Float32Array backed by an exact-sized ArrayBuffer. */
function concatFloat32(
  chunks: readonly Float32Array[],
): Float32Array<ArrayBuffer> {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Float32Array(new ArrayBuffer(total * 4));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/** Drains up to `maxSamples` from a FIFO chunk queue without exceeding the server chunk limit. */
export function drainBoundedChunks(
  pending: Float32Array[],
  maxSamples = MAX_BATCH_SAMPLES,
): Float32Array<ArrayBuffer> {
  if (pending.length === 0 || maxSamples <= 0) {
    return new Float32Array(new ArrayBuffer(0));
  }
  const taken: Float32Array[] = [];
  let remaining = maxSamples;
  while (pending.length > 0 && remaining > 0) {
    const head = pending[0];
    if (head === undefined) break;
    if (head.length <= remaining) {
      taken.push(head);
      pending.shift();
      remaining -= head.length;
    } else {
      taken.push(head.subarray(0, remaining));
      pending[0] = head.subarray(remaining);
      remaining = 0;
    }
  }
  return concatFloat32(taken);
}

/** Opens the microphone and streams 16 kHz mono Float32 PCM deltas through an AudioWorklet. */
export async function startAudioCapture(
  signal: AbortSignal,
  onLimit: () => void,
): Promise<CaptureHandle> {
  if (signal.aborted) {
    throw new DOMException("The capture was aborted.", "AbortError");
  }
  const context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
  const pending: Float32Array[] = [];
  let pendingSamples = 0;
  let totalSamples = 0;
  let stopped = false;
  let stream: MediaStream | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let worklet: AudioWorkletNode | null = null;
  let silence: GainNode | null = null;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    signal.removeEventListener("abort", stop);
    if (worklet !== null) {
      worklet.port.onmessage = null;
      worklet.disconnect();
    }
    source?.disconnect();
    silence?.disconnect();
    if (stream !== null) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    void context.close();
  };

  signal.addEventListener("abort", stop, { once: true });

  try {
    await context.audioWorklet.addModule(PCM_CAPTURE_WORKLET_URL);
    if (stopped || signal.aborted) {
      throw new DOMException("The capture was aborted.", "AbortError");
    }
    const acquired = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    // If abort fired while getUserMedia was pending, stop() already returned early; release tracks now.
    if (stopped || signal.aborted) {
      for (const track of acquired.getTracks()) track.stop();
      throw new DOMException("The capture was aborted.", "AbortError");
    }
    stream = acquired;
    if (context.state === "suspended") await context.resume();
    if (stopped || signal.aborted) {
      throw new DOMException("The capture was aborted.", "AbortError");
    }

    source = context.createMediaStreamSource(stream);
    worklet = new AudioWorkletNode(context, "pcm-capture", {
      channelCount: 1,
      channelCountMode: "explicit",
    });
    // Routing through a zero-gain node keeps the graph pulling frames without speaker playback.
    silence = context.createGain();
    silence.gain.value = 0;
    worklet.port.onmessage = (event: MessageEvent<unknown>) => {
      if (
        stopped ||
        !(event.data instanceof Float32Array) ||
        event.data.length === 0
      )
        return;
      const remaining = MAX_CAPTURE_SAMPLES - totalSamples;
      if (remaining <= 0) {
        onLimit();
        return;
      }
      const next =
        event.data.length > remaining
          ? event.data.subarray(0, remaining)
          : event.data;
      pending.push(next);
      pendingSamples += next.length;
      totalSamples += next.length;
      if (totalSamples >= MAX_CAPTURE_SAMPLES) onLimit();
    };
    source.connect(worklet);
    worklet.connect(silence);
    silence.connect(context.destination);

    return {
      drain: (maxSamples = MAX_BATCH_SAMPLES) => {
        const drained = drainBoundedChunks(pending, maxSamples);
        pendingSamples = Math.max(0, pendingSamples - drained.length);
        return drained;
      },
      pendingCount: () => pendingSamples,
      stop,
    };
  } catch (cause) {
    stop();
    throw cause;
  }
}
