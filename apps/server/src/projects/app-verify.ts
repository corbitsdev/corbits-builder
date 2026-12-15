import type { SessionContext } from "./shared.ts";

// Single-writer lock for app/: at most one inApp agent may mutate app/ per session.
const appWriters = new WeakMap<SessionContext, string>();

export function activeAppWriter(session: SessionContext): string | undefined {
  const locked = appWriters.get(session);
  if (locked !== undefined) return locked;
  return session.project.data.runs.find(
    (run) => run.status === "running" && session.inApp(run),
  )?.runId;
}

export function acquireAppWriter(
  session: SessionContext,
  runId: string,
  label: string,
): string | undefined {
  const active = activeAppWriter(session);
  if (active !== undefined && active !== runId) {
    return `Cannot ${label}: agent ${active} is already editing app/. Wait for ${active} to report back, or stop it first with builder agents stop ${active}.`;
  }
  appWriters.set(session, runId);
  return undefined;
}

export function assertAppWriter(
  session: SessionContext,
  runId: string,
  label: string,
) {
  const busy = acquireAppWriter(session, runId, label);
  if (busy) throw new Error(busy);
}

export function releaseAppWriter(session: SessionContext, runId: string) {
  if (appWriters.get(session) === runId) appWriters.delete(session);
}
