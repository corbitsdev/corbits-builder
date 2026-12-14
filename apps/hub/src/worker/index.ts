// The agent worker: the coordinator's and every plugin agent's director, with the hub's ports. The
// hub embeds one; an external worker process builds the same against the hub's executor binding.
import { agentDirector } from "@corbits-builder/agent-runtime";
import { getLogger } from "@corbits-builder/log";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import {
  createWorkerHost,
  type WorkerHost,
  type WorkerHostOptions,
} from "@corbits-builder/worker-host";
import { browserServer } from "../builds/browser.ts";
import { CHECK_DESIGN_TOOL } from "../builds/design-submission.ts";
import { FINISH_CHECK } from "../builds/workspace-paths.ts";
import { requestErrorMetadata } from "../request-error.ts";
import type { HubServices } from "../services.ts";
import { agentAdapters, type DoneChecks } from "./adapters.ts";
import { directorSpecs, type DirectorServices } from "./directors.ts";
import { mcpServers } from "./mcp.ts";
import { modelBinding } from "./model-binding.ts";
import { slotRelease } from "./slot-release.ts";
import { toolPolicy } from "./tool-policy.ts";

export type { DoneChecks } from "./adapters.ts";

/** The hub's services, its tool ports, and the done checks a specialist's reply waits on. */
export type AgentWorkerServices = HubServices &
  Pick<DirectorServices, "host" | "codingWorkspaces" | "ssh"> & {
    readonly checks: DoneChecks;
  };

// A run's lease is held this long after each decision, so the next message to an open run is taken
// by the worker that already holds its state rather than folded again elsewhere.
const LINGER_MS = 30_000;

const log = getLogger(["corbits-builder", "worker"]);

export async function createAgentWorker(
  hub: AgentWorkerServices,
  catalog: Catalog,
  endpoint: WorkerHostOptions["endpoint"],
  options: { readonly concurrency: number },
): Promise<WorkerHost> {
  const onError = (error: unknown, runId?: string) =>
    log.error("The agent worker reported an error", {
      ...(runId === undefined ? {} : { runId }),
      ...requestErrorMetadata(error),
    });
  const slots = slotRelease(hub.runs, hub.workspaces, onError);
  const services: AgentWorkerServices = {
    ...hub,
    workspaces: slots.workspaces,
  };
  try {
    const { specs, agents } = await directorSpecs(services, catalog);
    const models = modelBinding(services.models);
    const host = createWorkerHost({
      endpoint,
      directors: specs.map((spec) => agentDirector(spec)),
      models,
      policy: toolPolicy({ directors: specs, approvals: services.approvals }),
      deltas: services.deltas,
      adapters: agentAdapters(services, models, catalog, {
        app: FINISH_CHECK,
        design: CHECK_DESIGN_TOOL,
      }),
      mcp: mcpServers({
        services,
        agentOf: (ref) => agents.get(ref),
        browserServer: browserServer(services.codingWorkspaces),
        failed: onError,
      }),
      concurrency: options.concurrency,
      lingerMs: LINGER_MS,
      onError,
    });
    return {
      stopped: host.stopped,
      async [Symbol.asyncDispose]() {
        await host[Symbol.asyncDispose]();
        await slots.dispose();
      },
    };
  } catch (error) {
    await slots.dispose();
    throw error;
  }
}
