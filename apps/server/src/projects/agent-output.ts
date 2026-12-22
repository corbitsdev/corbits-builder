import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  appFiles,
  VALUES_FILE,
} from "@corbits-builder/isolation/preview-runner";
import { isBundleKind } from "@corbits-builder/schemas/artifact";
import { mergeOrigins } from "../core/project-module.ts";
import { batchMoved, fileDesign, keepReply } from "./design-batch.ts";
import type { Change, RunRecord } from "./project.ts";
import { AGENTS_FOLDER, isErrorCode, type SessionContext } from "./shared.ts";

/** Where the coordinator finds an agent's work in its own workspace. */
export function workIn(session: SessionContext, run: RunRecord) {
  return session.inApp(run) ? "app/" : `${AGENTS_FOLDER}/${run.runId}/`;
}

/** The builder files save call that shows an agent's work to the person. */
async function saveHint(session: SessionContext, run: RunRecord) {
  const where = workIn(session, run);
  const values = (await Bun.file(
    join(session.workspaceOf(run), VALUES_FILE),
  ).exists())
    ? ` --values ${where}${VALUES_FILE}`
    : "";
  if (session.inApp(run)) return `builder files save app${values}`;
  if (
    session.catalog.packages.get(run.workflow)?.agent.workspace?.kind ===
    "design"
  )
    return `builder files save ${where}out --title "${run.concept ?? "the name you use with the person"}"`;
  if (run.kind && (isBundleKind(run.kind) || run.kind === "approval_package")) {
    return `builder files save ${where}out --kind ${run.kind}${values}`;
  }
  const kind = run.kind ? ` --kind ${run.kind}` : " --kind <kind>";
  return `builder files save ${where}out/document.md${kind}${values}`;
}

/** What an agent has written that is worth showing the person, by path in its workspace. */
export async function made(
  session: SessionContext,
  run: RunRecord,
): Promise<string[]> {
  const workspace = session.workspaceOf(run);
  if (session.inApp(run)) {
    const since = Date.parse(run.stretchAt);
    return (await appFiles(workspace))
      .filter(({ changedAt }) => changedAt > since)
      .map(({ path }) => path);
  }
  return (await readFolderNames(join(workspace, "out"))).map(
    (path) => `out/${path}`,
  );
}

async function readFolderNames(root: string): Promise<string[]> {
  try {
    return (await readdir(root, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)))
      .sort();
  } catch (cause) {
    // A folder the agent never wrote is empty; anything else is a real failure.
    if (isErrorCode(cause, "ENOENT")) return [];
    throw cause;
  }
}

async function recordAndNote(
  session: SessionContext,
  runId: string,
  change: Change,
  expectedStatus: RunRecord["status"],
  report: string,
  beforeNote?: () => Promise<void>,
) {
  const epoch = session.stopEpoch;
  if (session.isStopping) return;
  const run = session.run(runId);
  if (run.status !== "running") return;
  const origins = mergeOrigins(run.origins, [
    { plugin: run.plugin, action: run.action },
  ]);
  await session.withHandoff(origins, async () => {
    await session.project.record(change);
    if (session.run(runId).status !== expectedStatus) return;
    if (beforeNote !== undefined) await beforeNote();
    if (run.batch !== undefined) return batchMoved(session, run.batch, epoch);
    await session.note(report, true, origins, epoch);
  });
}

export async function failRun(
  session: SessionContext,
  runId: string,
  agent: string,
  again: string,
  error: string,
  detail = "",
) {
  const summary = `${agent} failed: ${error}${detail}`;
  await recordAndNote(
    session,
    runId,
    { type: "run.ended", runId, status: "failed", error },
    "failed",
    `${summary}\n\nNext: ${again}, or tell the person what went wrong.`,
    () => session.project.recordError(summary),
  );
}

export async function pauseRun(
  session: SessionContext,
  record: RunRecord,
  agent: string,
  pause: string,
  reply: string,
) {
  const { runId } = record;
  const where = workIn(session, record);
  const wrote = await made(session, record);
  const wroteLine =
    wrote.length > 0
      ? `It wrote ${wrote.map((path) => `${where}${path}`).join(", ")}.`
      : "It wrote nothing yet.";
  const report = [
    `${agent} paused: ${pause}.`,
    reply,
    wroteLine,
    `Next: builder agents continue ${runId} --note "what to do next", ${await saveHint(session, record)} to take what it has, or builder agents stop ${runId}.`,
  ].join("\n\n");
  if (record.batch !== undefined) keepReply(session, runId, report);
  await recordAndNote(
    session,
    runId,
    { type: "run.paused", runId, reason: pause },
    "paused",
    report,
  );
}

export async function completeRun(
  session: SessionContext,
  record: RunRecord,
  agent: string,
  again: string,
  info: { reply: string; wrote: readonly string[]; presents: string | null },
) {
  if (record.batch !== undefined) {
    const problem = await fileDesign(session, record);
    if (problem !== undefined)
      return failRun(
        session,
        record.runId,
        agent,
        again,
        `its design was not filed: ${problem}`,
      );
    keepReply(session, record.runId, info.reply);
  }
  const where = workIn(session, record);
  const wroteLine =
    info.wrote.length > 0
      ? `It wrote ${info.wrote.map((path) => `${where}${path}`).join(", ")}.`
      : "";
  const report = [
    `${agent} is done.`,
    info.reply,
    `Its work is in ${where}. ${wroteLine}`.trim(),
    `Next: read it there, then ${await saveHint(session, record)} to show it to the person, or ${again}.`,
    info.presents ?? "",
  ]
    .filter((part) => part !== "")
    .join("\n\n");
  await recordAndNote(
    session,
    record.runId,
    { type: "run.ended", runId: record.runId, status: "completed" },
    "completed",
    report,
  );
}
