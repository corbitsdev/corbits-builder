// The refs come from the agent runtime, as the worker names its directors with them; the hub's own
// modules that name them load the plugin catalog, which a test reads only once its fixture plugins
// are in place.
import { directorRef } from "@corbits-builder/agent-runtime";
import {
  runEnded,
  type Actor,
  type RunControl,
  type RunEvent,
  type RunRecord,
} from "@corbits-builder/run-control";

/**
 * Runs as a test reads them: through the hub's RunControl, never Core's tables. Every read is made
 * as the host within one project, the scope the hub's own reads of a project's runs have.
 */

/** The director ref of the coordinator's runs. */
export const COORDINATOR_REF = directorRef("coordinator");

/** The director ref of a plugin agent's runs, as the worker registers it. */
export const specialistRef = (plugin: string, agent: string) =>
  directorRef("specialist", plugin, agent);

/** The actor the hub reads a project's runs as. */
export const projectActor = (projectId: string): Actor => ({
  principal: "host",
  scope: { project: projectId },
});

/** Every run of the project, live or ended, with the labels given added to the project's. */
export async function projectRuns(
  runs: RunControl,
  projectId: string,
  options: { live?: boolean; labels?: Readonly<Record<string, string>> } = {},
): Promise<RunRecord[]> {
  const actor = projectActor(projectId);
  const found: RunRecord[] = [];
  let cursor: string | undefined;
  do {
    const page = await runs.list(actor, {
      labels: { ...options.labels, project: projectId },
      ...(options.live === undefined ? {} : { live: options.live }),
      ...(cursor === undefined ? {} : { cursor }),
    });
    found.push(...page.runs);
    cursor = page.cursor;
  } while (cursor !== undefined);
  return found;
}

/** One run of the project as Core holds it now. */
export const runRecord = (runs: RunControl, projectId: string, runId: string) =>
  runs.status(projectActor(projectId), runId);

/** The run's whole log in Builder's vocabulary, oldest first, read page by page. */
export async function runEvents(
  runs: RunControl,
  projectId: string,
  runId: string,
): Promise<RunEvent[]> {
  const found: RunEvent[] = [];
  let from: number | undefined;
  do {
    const page = await runs.events(
      projectActor(projectId),
      runId,
      from === undefined ? {} : { from },
    );
    found.push(...page.events);
    from = page.next;
  } while (from !== undefined);
  return found;
}

/** The run's conversation: its user and assistant turns. */
export const runConversation = (
  runs: RunControl,
  projectId: string,
  runId: string,
) => runs.conversation(projectActor(projectId), runId);

/** The gates open in the project, or on one of its runs. */
export const openGates = (
  runs: RunControl,
  projectId: string,
  runId?: string,
) =>
  runs.gates(
    projectActor(projectId),
    runId === undefined ? { labels: { project: projectId } } : { runId },
  );

/** The text of every assistant turn of the run, in order. */
export async function assistantTexts(
  runs: RunControl,
  projectId: string,
  runId: string,
): Promise<string[]> {
  return (await runConversation(runs, projectId, runId))
    .filter((entry) => entry.role === "assistant")
    .flatMap((entry) =>
      entry.content.flatMap((block) =>
        block.type === "text" ? [block.text] : [],
      ),
    );
}

/**
 * Polls the run until check answers something other than undefined, and answers that. Fails with
 * what it waited for, and the run's last record, after the time limit.
 */
export async function untilRun<T>(
  runs: RunControl,
  projectId: string,
  runId: string,
  what: string,
  check: (record: RunRecord) => T | undefined | Promise<T | undefined>,
  timeoutMs = 60_000,
): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  let last: RunRecord | undefined;
  while (performance.now() < deadline) {
    last = await runRecord(runs, projectId, runId);
    const found = await check(last);
    if (found !== undefined) return found;
    await Bun.sleep(200);
  }
  throw new Error(
    `Timed out waiting for ${what} on run ${runId}; last ${JSON.stringify(last)}`,
  );
}

/** Waits until the run has ended, and answers its last record. */
export const untilEnded = (
  runs: RunControl,
  projectId: string,
  runId: string,
  timeoutMs?: number,
) =>
  untilRun(
    runs,
    projectId,
    runId,
    "the run to end",
    (record) => (runEnded(record.status) ? record : undefined),
    timeoutMs,
  );
