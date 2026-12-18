// What every host process the hub spawns shares (the sandbox host, the command host and the live
// app host): the environment it is given, its stdout read as one JSON value a line, the tail of its
// stderr, and how it is stopped.
import { dirname } from "node:path";
import { parseJson } from "../lib/json.ts";

// How many of a host's last stderr lines are kept to say why it went away.
const STDERR_LINES = 40;

/**
 * What a host is given of this process's environment: a PATH to the hub's own Bun and the
 * operator's home and temp folders, never the hub's secrets.
 */
export const hostEnv = () => ({
  PATH: `${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`,
  // oxlint-disable-next-line eslint/no-restricted-properties
  ...(process.env["HOME"] ? { HOME: process.env["HOME"] } : {}),
  // oxlint-disable-next-line eslint/no-restricted-properties
  ...(process.env["TMPDIR"] ? { TMPDIR: process.env["TMPDIR"] } : {}),
});

/** Each non-blank line a host writes, parsed as JSON, in order; undefined for a line that is not JSON. */
export async function* jsonLines(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<unknown> {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of stream) {
    pending += decoder.decode(chunk, { stream: true });
    for (
      let end = pending.indexOf("\n");
      end !== -1;
      end = pending.indexOf("\n")
    ) {
      const line = pending.slice(0, end);
      pending = pending.slice(end + 1);
      if (line.trim()) yield parseJson(line);
    }
  }
}

/**
 * The last lines a host writes to stderr, kept up to date as it writes them until the stream ends.
 * A read that fails is passed to `failed`, and the lines read so far stay.
 */
export function stderrTail(
  stream: ReadableStream<Uint8Array>,
  failed: (error: unknown) => void,
): string[] {
  const tail: string[] = [];
  void (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of stream)
        for (const line of decoder.decode(chunk, { stream: true }).split("\n"))
          if (line.trim() && tail.push(line) > STDERR_LINES) tail.shift();
    } catch (error) {
      failed(error);
    }
  })();
  return tail;
}

/**
 * Asks a host to stop with SIGTERM, which every host answers by disposing its sandbox, and kills it
 * if it has not exited `graceMs` later. Resolves with its exit code.
 */
export async function stopChild(child: Bun.Subprocess, graceMs: number) {
  child.kill("SIGTERM");
  const kill = setTimeout(() => child.kill("SIGKILL"), graceMs);
  kill.unref();
  try {
    return await child.exited;
  } finally {
    clearTimeout(kill);
  }
}
