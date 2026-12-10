import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getLogger } from "@intx/log";
import { errorCode, requestErrorMetadata } from "../request-error.ts";
import { liveAppWording } from "../config/live-app.ts";
import type { AppRun } from "@corbits-builder/schemas/installed-workflows";
import { hostEnv } from "../plugins/command-runner.ts";
import type { HostSource } from "./host.ts";
import { hostReports, type HostReport } from "./host-report.ts";
import type { createLiveAppProxy } from "./proxy.ts";

const log = getLogger(["corbits-builder", "hub", "live-app"]);
const HOST = fileURLToPath(new URL("./host.ts", import.meta.url));
// The workspace page says it is open every few seconds; an app no one has opened for this long stops.
const GRACE_MS = 60_000;
const SWEEP_MS = 5_000;

// A source the host already follows is not sent again: a directory by its path, a bundle by its hash.
export type LiveAppSource = { key: string; source: HostSource };

/** Maps each distinct host app launch to a monotonic runner revision, keeping slow probes steady. */
function nextRunnerState(
  run: Pick<Run, "lastHostRevision" | "lastRevision">,
  report: HostReport,
  nextRevision: () => number,
): HostReport {
  if (report.state !== "running") return report;
  if (
    run.lastHostRevision === report.revision &&
    run.lastRevision !== undefined
  ) {
    return { ...report, revision: run.lastRevision };
  }
  const revision = nextRevision();
  run.lastHostRevision = report.revision;
  run.lastRevision = revision;
  return { ...report, revision };
}

type Run = {
  key: string;
  child: Bun.Subprocess<"pipe", "pipe", "pipe">;
  state: HostReport;
  lastHostRevision?: number;
  lastRevision?: number;
  stderr: string[];
  lastSeen: number;
};

/**
 * Runs each open project's app, one host process per project (host.ts), from a workspace of its
 * own under the hub's data directory. The app starts when the project is opened, follows its
 * source's files while it runs, and stops once no one has had the project open for a short while.
 */
export function createLiveAppRunner(options: {
  dataDir: string;
  lastUsed: (projectId: string) => number | undefined;
  onStop: (projectId: string) => void;
}) {
  const runs = new Map<string, Run>();
  let revision = 0;
  const nextRevision = () => {
    revision += 1;
    return revision;
  };

  function stop(projectId: string) {
    const run = runs.get(projectId);
    if (!run) return;
    runs.delete(projectId);
    options.onStop(projectId);
    run.child.kill("SIGTERM");
    setTimeout(() => run.child.kill("SIGKILL"), 10_000).unref();
  }

  const sweep = setInterval(() => {
    for (const [projectId, run] of runs)
      if (
        Math.max(run.lastSeen, options.lastUsed(projectId) ?? 0) <
        Date.now() - GRACE_MS
      )
        stop(projectId);
  }, SWEEP_MS);
  sweep.unref();

  async function follow(projectId: string, run: Run) {
    try {
      for await (const report of hostReports(run.child.stdout, (reason) => {
        log.warn("Skipped a live app host state line for {projectId}", {
          projectId,
          reason,
        });
      }))
        run.state = nextRunnerState(run, report, nextRevision);
    } catch (error) {
      log.warn("Reading the live app host's state failed for {projectId}", {
        projectId,
        ...errorCode(error),
        ...requestErrorMetadata(error),
      });
    }
  }

  async function collect(projectId: string, run: Run) {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of run.child.stderr)
        for (const line of decoder.decode(chunk, { stream: true }).split("\n"))
          if (line.trim() && run.stderr.push(line) > 40) run.stderr.shift();
    } catch (error) {
      log.warn("Reading the live app host's stderr failed for {projectId}", {
        projectId,
        ...errorCode(error),
        ...requestErrorMetadata(error),
      });
    }
  }

  async function failOnExit(
    projectId: string,
    run: Run,
    reading: Promise<void>,
  ) {
    // Lines the host wrote just before exiting are applied first, so the exit has the last word.
    const [code] = await Promise.all([run.child.exited, reading]);
    if (runs.get(projectId) !== run) return;
    // A failed check is passing; the exit code says more about why the app is gone.
    if (
      run.state.state !== "failed" ||
      run.state.error === liveAppWording.checkFailed
    )
      run.state = {
        state: "failed",
        error: liveAppWording.hostExited(code),
        log: run.stderr,
      };
  }

  function spawn(projectId: string, key: string, program: AppRun) {
    const workspace = resolve(
      options.dataDir,
      "live-apps",
      projectId,
      "workspace",
    );
    mkdirSync(workspace, { recursive: true });
    const child = Bun.spawn(
      [
        process.execPath,
        ...process.execArgv,
        HOST,
        workspace,
        JSON.stringify(program),
      ],
      {
        env: hostEnv(),
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const run: Run = {
      key,
      child,
      state: { state: "starting", phase: "starting", log: [] },
      stderr: [],
      lastSeen: Date.now(),
    };
    runs.set(projectId, run);
    const reading = follow(projectId, run);
    void collect(projectId, run);
    void failOnExit(projectId, run, reading);
    return run;
  }

  return {
    /** The project is open: its app runs from this source as program says, started if it is not running. */
    async keepAlive(
      projectId: string,
      { key, source }: LiveAppSource,
      program: AppRun,
    ) {
      let run = runs.get(projectId);
      if (run && run.child.exitCode !== null) {
        stop(projectId);
        run = undefined;
      }
      if (run) {
        run.lastSeen = Date.now();
        if (run.key === key) return;
        run.key = key;
      } else run = spawn(projectId, key, program);
      run.child.stdin.write(JSON.stringify(source) + "\n");
      await run.child.stdin.flush();
    },

    /** The project's app as its host last reported it, or undefined while it is not running. */
    state: (projectId: string): HostReport | undefined =>
      runs.get(projectId)?.state,

    stop,
    close() {
      clearInterval(sweep);
      for (const projectId of runs.keys()) stop(projectId);
    },
  };
}

export type LiveApps = {
  proxy: ReturnType<typeof createLiveAppProxy>;
  runner: ReturnType<typeof createLiveAppRunner>;
};
