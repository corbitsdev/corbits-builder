// A specialist's slot workspace is held by the worker process its run opened it in, so that process
// closes it when the run ends: the sandbox stops, and a run that completed marks the slot saved. A
// run whose end no process sees leaves no mark, so the next run starts from the saved app.
import { runEnded, type RunControl } from "@corbits-builder/run-control";
import { watchRuns } from "../runs/live-runs.ts";
import type { WorkspaceHost } from "../services.ts";

type SlotRun = Parameters<WorkspaceHost["close"]>[0];

type Held = {
  readonly run: SlotRun;
  /** The open still under way; a run that ends meanwhile is closed once it is done. */
  opening: Promise<unknown> | undefined;
};

export function slotRelease(
  runs: RunControl,
  host: WorkspaceHost,
  failed: (error: unknown, runId?: string) => void,
): { readonly workspaces: WorkspaceHost; dispose(): Promise<void> } {
  const held = new Map<string, Held>();
  const closing = new Map<number, Promise<void>>();
  const abort = new AbortController();

  let closes = 0;
  const close = ({ run, opening }: Held, saved: boolean) => {
    const id = closes++;
    closing.set(
      id,
      (async () => {
        try {
          // A slot that failed to open holds nothing of the run's to close.
          if (
            opening !== undefined &&
            !(await opening.then(
              () => true,
              () => false,
            ))
          )
            return;
          await host.close(run, { saved });
        } catch (error) {
          failed(error, run.runId);
        } finally {
          closing.delete(id);
        }
      })(),
    );
  };

  const watching = watchRuns(
    runs,
    abort.signal,
    (record) => {
      const entry = held.get(record.runId);
      if (entry === undefined || !runEnded(record.status)) return;
      held.delete(record.runId);
      close(entry, record.status === "completed");
    },
    failed,
  );

  return {
    workspaces: {
      ...host,
      async open(run) {
        // Held before the open is awaited, so an end that arrives meanwhile still closes the slot.
        const opening = host.open(run);
        const entry: Held = {
          run: { runId: run.runId, projectId: run.projectId, slot: run.slot },
          opening,
        };
        held.set(run.runId, entry);
        try {
          return await opening;
        } catch (error) {
          if (held.get(run.runId) === entry) held.delete(run.runId);
          throw error;
        } finally {
          entry.opening = undefined;
        }
      },
    },
    async dispose() {
      abort.abort();
      await watching;
      await Promise.allSettled(closing.values());
    },
  };
}
