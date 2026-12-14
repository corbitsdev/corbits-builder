import { getLogger } from "@corbits-builder/log";
import { createHubRuntime } from "./app.ts";
import { readHubEnvironment } from "./environment.ts";
import { runProcess } from "./lib/process.ts";
import { setupHubLogging } from "./logging.ts";

if (import.meta.main) {
  const environment = readHubEnvironment();
  await setupHubLogging(environment);
  const log = getLogger(["corbits-builder", "hub"]);
  await runProcess({
    log,
    name: "Hub",
    startupFailed:
      "Hub startup failed; check environment and database readiness",
    async start(startup) {
      const runtime = await createHubRuntime(environment);
      startup.closing(() => runtime.close());
      // A stop requested meanwhile must not open the port; the stop after startup closes the runtime.
      if (startup.stopRequested) return;
      const server = Bun.serve({
        hostname: runtime.hostname,
        port: runtime.port,
        // Bun's 10-second default drops slow routes; the run stream's 5-second heartbeat stays well inside this.
        idleTimeout: 120,
        fetch: runtime.app.fetch,
      });
      // The port closes before the worker and the node, so no request reaches a closed node.
      startup.closing(() => server.stop(true));
      await runtime.start();
      log.info("Hub ready: Postgres connected; worker {workerMode}", {
        workerMode: environment.WORKER_MODE,
      });
    },
  });
}
