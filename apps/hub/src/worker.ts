// An external worker process (WORKER_MODE=external on the hub): the same agent worker the hub
// embeds, on the same database and data volume, deciding runs through the hub's executor binding
// and posting live model output to the hub's delta relay.
import { getLogger } from "@corbits-builder/log";
import { createNode } from "@corbits-builder/run-control";
import { remoteDeltaSink } from "@corbits-builder/worker-host";
import { createAccessService } from "./projects/access.ts";
import { createHubServices } from "./hub-services.ts";
import { createDatabase } from "./db/index.ts";
import { readWorkerEnvironment } from "./environment.ts";
import { runProcess } from "./lib/process.ts";
import { setupHubLogging } from "./logging.ts";
import { CATALOG } from "./plugins/catalog.ts";
import { errorMetadata as hubErrorMetadata } from "./request-error.ts";
import { createAgentWorker } from "./worker/index.ts";

// A worker's own failures carry no request data, and their message is what names the cause, such
// as a refused hub address, so it is logged with them.
const errorMetadata = (error: unknown) => ({
  ...hubErrorMetadata(error),
  ...(error instanceof Error ? { errorMessage: error.message } : {}),
});

if (import.meta.main) {
  const environment = readWorkerEnvironment();
  await setupHubLogging(environment);
  const log = getLogger(["corbits-builder", "worker"]);
  await runProcess({
    log,
    name: "Worker",
    startupFailed:
      "Worker startup failed; check environment, database and hub readiness",
    errorMetadata,
    async start(startup) {
      const db = createDatabase(environment.database);
      startup.closing(() => db.close());
      // Tool handlers read and start runs as the hub does, so the worker opens a node of its own on
      // the same stores for RunControl; Core serves several hub processes on one set of stores. It
      // accepts no worker: the worker below decides through the hub's binding.
      const node = await createNode({
        databaseUrl: environment.databaseUrl,
        schema: "core",
        workerTokens: [],
        onError: (error, runId) =>
          log.error("The node reported an error", {
            ...(runId === undefined ? {} : { runId }),
            ...errorMetadata(error),
          }),
      });
      startup.closing(() => node[Symbol.asyncDispose]());
      const hub = await createHubServices(environment, {
        db,
        runs: node.control,
        access: createAccessService(db.db),
        // Live text is fanned out by the hub people stream from; this process only forwards it.
        deltas: remoteDeltaSink({
          url: `${environment.hubInternalURL}/internal/deltas`,
          token: environment.workerToken,
        }),
      });
      startup.closing(() => hub.close());
      // A stop requested meanwhile must not start claiming runs; the stop closes what is open.
      if (startup.stopRequested) return;
      const worker = await createAgentWorker(
        hub.worker,
        CATALOG,
        {
          endpoint: `${environment.hubInternalURL}/internal/core`,
          token: environment.workerToken,
          insecure: environment.HUB_INTERNAL_INSECURE,
        },
        { concurrency: environment.WORKER_CONCURRENCY },
      );
      startup.closing(() => worker[Symbol.asyncDispose]());
      log.info("Worker ready: deciding runs for {hub}", {
        hub: environment.hubInternalURL,
      });
      return { stopped: worker.stopped };
    },
  });
}
