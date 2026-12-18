import type { Actor, RunControl, RunEvent } from "@corbits-builder/run-control";

const EVENT_PAGE = 1000;

/** Every event of a run, read a page at a time. */
export async function allEvents(
  runs: RunControl,
  actor: Actor,
  runId: string,
): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  let from: number | undefined = 1;
  while (from !== undefined) {
    const page = await runs.events(actor, runId, { from, limit: EVENT_PAGE });
    events.push(...page.events);
    from = page.next;
  }
  return events;
}
