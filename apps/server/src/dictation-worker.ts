import {
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  loadMoonshineModule,
  ModelArch,
  Transcriber,
  type Stream,
  type Transcript,
} from "@moonshine-ai/moonshine-wasm";

export type WorkerMessage =
  | { type: "status"; modelDir: string }
  | { type: "start"; sessionId: string; modelDir: string }
  | { type: "chunk"; sessionId: string; samples: Float32Array<ArrayBuffer> }
  | {
      type: "finish";
      sessionId: string;
      samples?: Float32Array<ArrayBuffer>;
    }
  | { type: "cancel"; sessionId: string };

export type WorkerRequest = WorkerMessage & { id: number };

export type WorkerResponse =
  | { id: number; ok: true; ready?: boolean; cached?: boolean; text?: string }
  | {
      id: number;
      ok: false;
      code: "dictation_unavailable" | "session_not_found";
      message: string;
      fatal?: boolean;
    };

type PinnedFile = readonly [name: string, size: number, sha256: string];

type VerifiedEntry = {
  size: number;
  mtimeMs: number;
  sha256: string;
};

declare const self: Worker;

const SAMPLE_RATE = 16_000;
const STREAM_UPDATE_INTERVAL_SECONDS = 0.4;
const MODEL_ARCH = ModelArch.TinyStreaming;
const DOWNLOAD_STALL_TIMEOUT_MS = 30_000;
const MODEL_BASE_URL =
  "https://download.moonshine.ai/model/tiny-streaming-en/quantized_26_07_30";

// Pinned to @moonshine-ai/moonshine-wasm@0.1.6 TinyStreaming English manifest.
const MODEL_FILES: readonly PinnedFile[] = [
  [
    "adapter.ort",
    1_319_664,
    "22ecc949e146c49667fda28d102d4e30749a107dc88a396292aa8f277ef1347c",
  ],
  [
    "cross_kv.ort",
    1_287_544,
    "143a36667b8d05fd9d04e8c337b7ee121f37ef299aea6b3d82bdb3d3401950b4",
  ],
  [
    "decoder_kv.ort",
    32_583_720,
    "8852553f312adb6c9aa4d17418015049b30f412209ee569d336548c0044627de",
  ],
  [
    "encoder.ort",
    7_675_440,
    "a8414e1a5dedf9f2093d7680601dd8a9b0433e7020260eafe0e370ead91134ca",
  ],
  [
    "frontend.ort",
    8_324_920,
    "271a563251f11e6311949530f8025ed4d345c5d69d4ac1efa74093779927d636",
  ],
  [
    "streaming_config.json",
    509,
    "74fe5ddebd63b17caf59e8a3b18c17547ff7bce1642050edbb1c3962674f8950",
  ],
  [
    "tokenizer.bin",
    249_974,
    "6884b35fd6377d4c4d32336a0bc152f36b64d1e45b6503683cdc238250a8472d",
  ],
];

function sha256Hex(bytes: Uint8Array): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(bytes);
  return hasher.digest("hex");
}

function transcriptText(transcript: Transcript): string {
  return transcript.lines
    .map((line) => line.text.trim())
    .filter(Boolean)
    .join(" ");
}

async function readFileBytes(filePath: string): Promise<Uint8Array> {
  const buf = await readFile(filePath);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

async function verifyCachedFile(
  filePath: string,
  size: number,
  sha256: string,
  verifiedCache: Map<string, VerifiedEntry>,
  loadBytes: boolean,
): Promise<Uint8Array | boolean> {
  try {
    const info = await lstat(filePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size !== size) {
      verifiedCache.delete(filePath);
      return false;
    }
    const memo = verifiedCache.get(filePath);
    const alreadyVerified =
      memo !== undefined &&
      memo.size === info.size &&
      memo.mtimeMs === info.mtimeMs &&
      memo.sha256 === sha256;
    if (alreadyVerified) {
      return loadBytes ? await readFileBytes(filePath) : true;
    }
    const bytes = await readFileBytes(filePath);
    if (sha256Hex(bytes) !== sha256) {
      verifiedCache.delete(filePath);
      return false;
    }
    verifiedCache.set(filePath, {
      size: info.size,
      mtimeMs: info.mtimeMs,
      sha256,
    });
    return loadBytes ? bytes : true;
  } catch {
    verifiedCache.delete(filePath);
    return false;
  }
}

async function readBoundedResponse(
  response: Response,
  name: string,
  expectedSize: number,
  expectedSha256: string,
  signal: AbortSignal,
  onProgress: () => void,
): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > expectedSize) {
    throw new Error(
      `Model file ${name} exceeded allowed size (${String(expectedSize)} bytes).`,
    );
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (response.body) {
    const reader = response.body.getReader();
    const cancelOnAbort = () => {
      void reader.cancel(signal.reason);
    };
    if (signal.aborted) {
      cancelOnAbort();
    } else {
      signal.addEventListener("abort", cancelOnAbort, { once: true });
    }
    try {
      for (
        let next = await reader.read();
        !next.done;
        next = await reader.read()
      ) {
        signal.throwIfAborted();
        onProgress();
        total += next.value.byteLength;
        if (total > expectedSize) {
          await reader.cancel();
          throw new Error(
            `Model file ${name} exceeded allowed size (${String(expectedSize)} bytes).`,
          );
        }
        chunks.push(next.value);
      }
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener("abort", cancelOnAbort);
      reader.releaseLock();
    }
  }
  if (total !== expectedSize) {
    throw new Error(
      `Size mismatch for ${name}: expected ${String(expectedSize)}, got ${String(total)}.`,
    );
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (sha256Hex(combined) !== expectedSha256) {
    throw new Error(`Checksum mismatch for ${name}.`);
  }
  return combined;
}

async function loadModelFile(
  modelDir: string,
  [name, size, sha256]: PinnedFile,
  sharedSignal: AbortSignal,
  verifiedCache: Map<string, VerifiedEntry>,
): Promise<readonly [name: string, bytes: Uint8Array]> {
  const filePath = join(modelDir, name);
  const cached = await verifyCachedFile(
    filePath,
    size,
    sha256,
    verifiedCache,
    true,
  );
  if (cached instanceof Uint8Array) return [name, cached];

  const controller = new AbortController();
  const onSharedAbort = () => controller.abort(sharedSignal.reason);
  if (sharedSignal.aborted) {
    onSharedAbort();
  } else {
    sharedSignal.addEventListener("abort", onSharedAbort, { once: true });
  }

  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  const resetStallTimer = (message: string) => {
    if (stallTimer !== undefined) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      controller.abort(new Error(message));
    }, DOWNLOAD_STALL_TIMEOUT_MS);
  };

  resetStallTimer(`Timed out connecting to download ${name}.`);
  let bytes: Uint8Array;
  try {
    const response = await fetch(`${MODEL_BASE_URL}/${name}`, {
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(
        `Failed to download ${name}: ${String(response.status)} ${response.statusText}`,
      );
    }
    resetStallTimer(`Download of ${name} stalled.`);
    bytes = await readBoundedResponse(
      response,
      name,
      size,
      sha256,
      controller.signal,
      () => resetStallTimer(`Download of ${name} stalled.`),
    );
  } finally {
    if (stallTimer !== undefined) clearTimeout(stallTimer);
    sharedSignal.removeEventListener("abort", onSharedAbort);
  }

  const tempPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, bytes);
    await rename(tempPath, filePath);
    const info = await lstat(filePath);
    verifiedCache.set(filePath, {
      size: info.size,
      mtimeMs: info.mtimeMs,
      sha256,
    });
  } catch (cause) {
    try {
      await rm(tempPath, { force: true });
    } catch {
      // Best-effort temp cleanup.
    }
    throw cause;
  }
  return [name, bytes];
}

async function loadModelFiles(
  modelDir: string,
  verifiedCache: Map<string, VerifiedEntry>,
): Promise<Map<string, Uint8Array>> {
  await mkdir(modelDir, { recursive: true });
  const groupAbort = new AbortController();
  try {
    const entries = await Promise.all(
      MODEL_FILES.map((file) =>
        loadModelFile(modelDir, file, groupAbort.signal, verifiedCache),
      ),
    );
    return new Map(entries);
  } catch (cause) {
    groupAbort.abort(cause);
    throw cause;
  }
}

function createWorkerRuntime() {
  const verifiedCache = new Map<string, VerifiedEntry>();
  let transcriber: Transcriber | undefined;
  let active: { sessionId: string; stream: Stream } | undefined;

  const closeActive = () => {
    if (active === undefined) return;
    try {
      active.stream.close();
    } finally {
      active = undefined;
    }
  };

  async function handle(request: WorkerRequest): Promise<WorkerResponse> {
    try {
      if (request.type === "status") {
        if (transcriber !== undefined) {
          return { id: request.id, ok: true, ready: true, cached: true };
        }
        for (const [name, size, sha256] of MODEL_FILES) {
          const ok = await verifyCachedFile(
            join(request.modelDir, name),
            size,
            sha256,
            verifiedCache,
            false,
          );
          if (ok !== true) {
            return { id: request.id, ok: true, ready: false, cached: false };
          }
        }
        return { id: request.id, ok: true, ready: false, cached: true };
      }

      if (request.type === "start") {
        if (transcriber === undefined) {
          const module = await loadMoonshineModule();
          transcriber = await Transcriber.load({
            files: await loadModelFiles(request.modelDir, verifiedCache),
            modelArch: MODEL_ARCH,
            module,
          });
        }
        closeActive();
        const stream = transcriber.createStream({
          updateInterval: STREAM_UPDATE_INTERVAL_SECONDS,
        });
        stream.start();
        active = { sessionId: request.sessionId, stream };
        return { id: request.id, ok: true };
      }

      if (request.type === "cancel") {
        if (active?.sessionId === request.sessionId) closeActive();
        return { id: request.id, ok: true };
      }

      if (active?.sessionId !== request.sessionId) {
        return {
          id: request.id,
          ok: false,
          code: "session_not_found",
          message: "Dictation session is no longer active.",
        };
      }

      if (request.type === "chunk") {
        active.stream.addAudio(request.samples, SAMPLE_RATE);
        return {
          id: request.id,
          ok: true,
          text: transcriptText(active.stream.transcribe()),
        };
      }

      const current = active.stream;
      try {
        if (request.samples !== undefined && request.samples.length > 0) {
          current.addAudio(request.samples, SAMPLE_RATE);
        }
        // Stream.stop() flushes one ForceUpdate pass; transcribe() without ForceUpdate reads that snapshot.
        current.stop();
        return {
          id: request.id,
          ok: true,
          text: transcriptText(current.transcribe()),
        };
      } finally {
        closeActive();
      }
    } catch {
      return {
        id: request.id,
        ok: false,
        code: "dictation_unavailable",
        message: "Local voice model could not be loaded.",
        fatal: true,
      };
    }
  }

  return { handle };
}

if (!Bun.isMainThread) {
  const runtime = createWorkerRuntime();
  let busy = false;
  const pending: WorkerRequest[] = [];
  self.onmessage = (event: MessageEvent<WorkerRequest>) => {
    pending.push(event.data);
    if (busy) return;
    busy = true;
    void (async () => {
      try {
        while (pending.length > 0) {
          const next = pending.shift();
          if (next !== undefined) self.postMessage(await runtime.handle(next));
        }
      } finally {
        busy = false;
      }
    })();
  };
}
