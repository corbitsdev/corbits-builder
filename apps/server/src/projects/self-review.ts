import {
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { join, relative } from "node:path";
import { AgentClosedError, type BuilderSendResult } from "@corbits-builder/ai";
import type { AgentReview } from "@corbits-builder/plugin";
import { ownValue } from "@corbits-builder/schemas/plugin-settings";
import { type } from "arktype";
import type { RunRecord } from "./project.ts";
import {
  isErrorCode,
  safeWriteInside,
  type Live,
  type SessionContext,
} from "./shared.ts";

// An agent that reports its work done can be asked, once and in the same conversation, to review what
// it made before anyone sees it. The review either finishes and leaves the work whole, or the work
// goes back to what it was before it.

const SHOTS = ".shots/";
/** Where a reviewed folder says what its review found, beside the pictures it looked at. */
const REVIEW_FILE = `${SHOTS}self-review.json`;

const SelfReview = type("string.json.parse").to({
  found: type({
    picture: "string",
    problem: "string > 0",
    fixed: "boolean",
  }).array(),
});

/** Whether the person turned this review on in the plugin's settings. */
export const reviewIsOn = (
  session: SessionContext,
  record: RunRecord,
  review: AgentReview,
) =>
  ownValue(session.options.access.pluginSettings(), record.plugin)?.values[
    review.setting
  ] === true;

type Kept = { hash: string; changedAt: number };

/** The files under a folder by path, none when it is not there. */
async function filesIn(root: string): Promise<Map<string, Kept>> {
  const files = new Map<string, Kept>();
  try {
    for (const entry of await readdir(root, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      files.set(relative(root, path), {
        hash: String(Bun.hash(await readFile(path))),
        changedAt: (await stat(path)).mtimeMs,
      });
    }
  } catch (cause) {
    if (!isErrorCode(cause, "ENOENT")) throw cause;
  }
  return files;
}

const isPicture = (path: string) =>
  path.startsWith(SHOTS) && path.endsWith(".png");
const isPage = (path: string) =>
  !path.startsWith(SHOTS) && /\.(?:html|css|js)$/.test(path);

/** Why the work a review left cannot replace what it was given, or undefined when it can. */
function brokenBy(
  before: ReadonlyMap<string, Kept>,
  after: ReadonlyMap<string, Kept>,
): string | undefined {
  const pictures = [...before].filter(
    ([path]) => isPicture(path) && after.has(path),
  );
  const lost = [...before].find(
    ([path, { hash }]) =>
      path !== REVIEW_FILE &&
      !after.has(path) &&
      // A picture that only repeated another one may go.
      !(isPicture(path) && pictures.some(([, other]) => other.hash === hash)),
  );
  if (lost) return `it removed ${lost[0]}`;
  const changed = [...after].filter(
    ([path, { hash }]) => isPage(path) && before.get(path)?.hash !== hash,
  );
  const changedAt = Math.max(0, ...changed.map(([, file]) => file.changedAt));
  const stale = [...after].find(
    ([path, file]) => isPicture(path) && file.changedAt < changedAt,
  );
  return stale && `it changed the design and left ${stale[0]} as it was`;
}

function unfinished(sent: BuilderSendResult): string | undefined {
  if (sent.outOfTime) return "it ran out of time";
  if (sent.paused) return "it stopped for input";
  if (sent.error !== undefined) return sent.error;
  if (sent.report.status === "failed" || sent.report.status === "cancelled")
    return `it ${sent.report.status}`;
  return undefined;
}

/** Leaves a record that reads, whatever the agent wrote. */
async function settleRecord(out: string, said: string) {
  const file = Bun.file(join(out, REVIEW_FILE));
  if (
    (await file.exists()) &&
    !(SelfReview(await file.text()) instanceof type.errors)
  )
    return;
  await safeWriteInside(
    out,
    REVIEW_FILE,
    `${JSON.stringify({ found: [], said }, null, 2)}\n`,
  );
}

/**
 * Asks an agent that finished its work to review it, and gives the result to hand back: its own reply
 * with the review's after it. What the work was before stays in the run's before-review folder.
 */
export async function selfReview(
  session: SessionContext,
  live: Live,
  first: BuilderSendResult,
  message: string,
): Promise<BuilderSendResult> {
  const { runId } = live.record;
  const out = join(session.workspaceOf(live.record), "out");
  const before = await filesIn(out);
  if (unfinished(first) !== undefined || before.size === 0) return first;
  const kept = join(session.project.root, "runs", runId, "before-review");
  await rm(kept, { recursive: true, force: true });
  await mkdir(kept, { recursive: true });
  await cp(out, join(kept, "out"), { recursive: true, verbatimSymlinks: true });
  const putBack = async (why: string): Promise<BuilderSendResult> => {
    await rm(out, { recursive: true, force: true });
    await rename(join(kept, "out"), out);
    return {
      ...first,
      reply: `${first.reply.trim()}\n\nIts review of its own work was not kept, because ${why}. This is the work as it was before that review.`,
    };
  };
  let sent: BuilderSendResult;
  try {
    sent = await live.agent.send(message);
  } catch (cause) {
    const result = await putBack(
      cause instanceof Error ? cause.message : String(cause),
    );
    if (session.isClosed || cause instanceof AgentClosedError) throw cause;
    return result;
  }
  const why = unfinished(sent) ?? brokenBy(before, await filesIn(out));
  if (why !== undefined) return putBack(why);
  await settleRecord(out, sent.reply.trim());
  return { ...sent, reply: `${first.reply.trim()}\n\n${sent.reply.trim()}` };
}
