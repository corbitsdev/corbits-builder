import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { inheritedEnvironment } from "./environment.ts";

const SERVER_ENTRY = "apps/server/src/main.ts";
// Long enough for a first start to migrate the databases and load the plugins.
const READY_TIMEOUT_MS = 60_000;
// Long enough for the server to finish its runs and close its databases.
const STOP_GRACE_MS = 10_000;
// What an error shows of the server's last output.
const TAIL_LINES = 40;
const READY_LINE = /^Builder server is (already )?at (http:\/\/\S+)$/;

type ReadyLine = {
  /** Where the first window goes; a server this app started adds a one-time `local_token`. */
  url: URL;
  /** False when another process already serves the data folder and this child only named it. */
  owned: boolean;
};

function parseReadyLine(line: string): ReadyLine | undefined {
  const match = READY_LINE.exec(line.trim());
  if (match?.[2] === undefined) return undefined;
  return { url: new URL(match[2]), owned: match[1] === undefined };
}

export type SidecarOptions = {
  bun: string;
  /** The repository the server runs from. */
  root: string;
  log: (line: string) => void;
  /** Added to the server's environment. */
  extraEnvironment?: Readonly<Record<string, string>>;
  /** Called with the server's last output when a server this app started exits after reporting ready. */
  onExit: (detail: string) => void;
};

export type Sidecar = {
  /** Settles once the server reports ready; rejects if it exits, fails to run, or times out first. */
  ready: Promise<ReadyLine>;
  stop: () => Promise<void>;
};

/** Spawns `bun apps/server/src/main.ts`, which serves the data folder or names the server that does. */
export function startSidecar(options: SidecarOptions): Sidecar {
  const child = spawn(options.bun, [SERVER_ENTRY], {
    cwd: options.root,
    env: {
      ...inheritedEnvironment,
      ...options.extraEnvironment,
      BUILDER_SINGLE_USER: "1",
      BUILDER_STOP_ON_STDIN_EOF: "1",
    },
    // The server's stdin is its lifeline: however this app ends, the pipe closes and the server
    // shuts down.
    stdio: ["pipe", "pipe", "pipe"],
    // Without this, Windows opens a console window for the server and for every command it runs.
    windowsHide: true,
  });
  const tail: string[] = [];
  const output = () => tail.join("\n");

  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE_MS);
    await exited;
    clearTimeout(timer);
  };

  const ready = new Promise<ReadyLine>((resolve, reject) => {
    let settled = false;
    let serving = false;
    const settle = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outcome();
    };
    const timer = setTimeout(() => {
      settle(() => {
        reject(
          new Error(
            `The server did not report ready within ${String(READY_TIMEOUT_MS / 1000)} seconds.\n\n${output()}`,
          ),
        );
      });
      void stop();
    }, READY_TIMEOUT_MS);

    const record = (stream: NodeJS.ReadableStream) => {
      createInterface({ input: stream }).on("line", (line) => {
        options.log(`[server] ${line}`);
        tail.push(line);
        if (tail.length > TAIL_LINES) tail.shift();
        const parsed = parseReadyLine(line);
        if (parsed !== undefined)
          settle(() => {
            serving = parsed.owned;
            resolve(parsed);
          });
      });
    };
    record(child.stdout);
    record(child.stderr);

    child.on("error", (cause) => {
      settle(() => {
        reject(
          new Error(
            `Could not run ${options.bun}: ${cause.message}. Install Bun or set BUILDER_BUN to its path.`,
          ),
        );
      });
    });
    // close, not exit: it comes after the last line of output, which may be the ready line.
    child.on("close", (code, signal) => {
      const how =
        signal === null
          ? `exited with code ${String(code)}`
          : `stopped by ${signal}`;
      if (serving) options.onExit(`The server ${how}.\n\n${output()}`);
      else
        settle(() => {
          reject(
            new Error(`The server ${how} before it was ready.\n\n${output()}`),
          );
        });
    });
  });

  return { ready, stop };
}
