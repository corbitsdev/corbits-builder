// The lifecycle the hub's and the worker's entrypoints share: start, stop once on SIGTERM or SIGINT,
// and exit on a failure nothing caught.
import type { Logger } from "@corbits-builder/log";
import { dispose } from "@logtape/logtape";
import { errorMetadata as hubErrorMetadata } from "../request-error.ts";

/** What a process's start is given: where it registers what it opened, and whether to stop. */
export type ProcessStartup = {
  /** Closes what was just opened, at stop, after everything opened later. */
  closing(close: () => PromiseLike<unknown>): void;
  /** A stop came during startup: start opens nothing more that takes work. */
  readonly stopRequested: boolean;
};

export async function runProcess(options: {
  readonly log: Logger;
  /** The process as its log lines name it, such as "Hub". */
  readonly name: string;
  /** What a startup failure's log line says to check. */
  readonly startupFailed: string;
  /**
   * Opens the process. A process whose work ends by itself resolves `stopped` then, and stops; one
   * without runs until a signal stops it.
   */
  start(
    startup: ProcessStartup,
  ): Promise<{ readonly stopped?: Promise<void> | undefined } | void>;
  /** What a log line carries of a thrown error; the hub's error metadata by default. */
  readonly errorMetadata?: (error: unknown) => Record<string, unknown>;
}): Promise<void> {
  const { log, name } = options;
  const metadata = options.errorMetadata ?? hubErrorMetadata;
  const closing: (() => PromiseLike<unknown>)[] = [];
  let stopping: Promise<void> | undefined;
  let stopRequested = false;
  let startupDone = false;

  const stop = () =>
    (stopping ??= (async () => {
      for (const close of [...closing.toReversed(), dispose]) {
        try {
          await close();
        } catch (error) {
          log.error(`${name} shutdown failed`, metadata(error));
          process.exitCode = 1;
        }
      }
    })());
  const exitOnFatal = (message: string) => async (error: unknown) => {
    try {
      log.error(message, metadata(error));
      // Unlike a signal, this does not wait for startup: a startup stuck on the failure would keep
      // the process up instead of letting its supervisor restart it.
      await stop();
    } finally {
      // Handles a failed shutdown left open would keep a broken process alive.
      process.exit(1);
    }
  };
  process.on(
    "unhandledRejection",
    exitOnFatal(`${name} hit an unhandled rejection`),
  );
  process.on(
    "uncaughtException",
    exitOnFatal(`${name} hit an uncaught exception`),
  );
  // A stop during startup is acted on once startup finishes, so it closes everything startup
  // opened rather than only what it had opened when the signal came.
  const requestStop = () => {
    stopRequested = true;
    if (startupDone) void stop();
  };
  process.once("SIGTERM", requestStop);
  process.once("SIGINT", requestStop);

  let stopped: Promise<void> | undefined;
  try {
    const started = await options.start({
      closing: (close) => {
        closing.push(close);
      },
      get stopRequested() {
        return stopRequested;
      },
    });
    stopped = started?.stopped;
  } catch (error) {
    log.error(options.startupFailed, metadata(error));
    process.exitCode = 1;
    stopRequested = true;
  }
  startupDone = true;
  if (!stopRequested && stopped !== undefined) await stopped;
  if (stopRequested || stopped !== undefined) await stop();
}
