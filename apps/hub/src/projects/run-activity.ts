import { type } from "arktype";
import type {
  Actor as RunActor,
  RunControl,
  RunEvent,
} from "@corbits-builder/run-control";
import {
  REPORT_BLOCKED_TOOL,
  RunBlock,
  type ActivityTool,
} from "@corbits-builder/schemas/activity";
import type { RunProgress } from "@corbits-builder/schemas/artifact";
import { GateRequest } from "@corbits-builder/schemas/gate";
import { wireToolName } from "../runs/tool-names.ts";

// The argument that names what a call touches, in the order a tool is likely to carry it.
const SUBJECT_KEYS = [
  "path",
  "file",
  "name",
  "command",
  "pattern",
  "query",
  "kind",
  "packages",
];
// Progress names a call by what it targets, never by text the model wrote into it.
const TARGET_KEYS = ["path", "file", "name", "kind", "packages"];
const WRITE_TOOLS = new Set(["write_file", "edit_file"]);
const MAX_TARGET = 60;
const RECENT_PROGRESS = 5;
const PROGRESS_FILES = 8;
const MAX_SUBJECT = 120;
const MAX_SAID = 280;
const RECENT_TOOLS = 3;
// How many runs' folds are kept; a run read again after it fell out is folded from its start.
const MAX_RUNS = 512;
const PAGE = 500;

/** A tool approval a run asked the person for, and how they answered once they did. */
export type SeenApproval = {
  readonly runId: string;
  readonly gateId: string;
  readonly toolName: string;
  readonly toolArguments: Record<string, unknown>;
  readonly openedAt: string;
  readonly decision?: "approved" | "denied";
  readonly answeredAt?: string;
};

type Fold = {
  next: number;
  tools: (ActivityTool & { callId: string })[];
  recent: { label: string; at: string }[];
  writing: Map<string, string>;
  // Every path a successful write landed on, most recent last.
  files: string[];
  turns: number;
  lastActivityAt?: string;
  said?: string;
  // When the run last started or finished a turn: the start of its working or waiting.
  since?: string;
  working: boolean;
  reporting: Map<string, typeof RunBlock.infer>;
  block?: typeof RunBlock.infer;
  approvals: Map<string, SeenApproval>;
};

const fresh = (): Fold => ({
  next: 1,
  tools: [],
  recent: [],
  writing: new Map(),
  files: [],
  turns: 0,
  working: false,
  reporting: new Map(),
  approvals: new Map(),
});

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max - 1) + "…" : flat;
};

function subjectOf(
  args: Record<string, unknown>,
  keys = SUBJECT_KEYS,
  max = MAX_SUBJECT,
): string | undefined {
  for (const key of keys) {
    const value = args[key];
    const text = Array.isArray(value)
      ? value.filter((item) => typeof item === "string").join(", ")
      : value;
    if (typeof text === "string" && text.trim() !== "") return clip(text, max);
  }
  return undefined;
}

function startTurn(run: Fold, at: string) {
  run.working = true;
  run.turns += 1;
  run.since = at;
  run.lastActivityAt = at;
  run.tools = [];
  delete run.said;
}

function rest(run: Fold, at: string) {
  run.working = false;
  run.since = at;
}

function apply(run: Fold, runId: string, event: RunEvent) {
  switch (event.kind) {
    case "started":
    case "message":
    case "child-ended":
      startTurn(run, event.at);
      return;
    case "gate-answered": {
      const asked = run.approvals.get(event.gateId);
      if (asked && event.decision !== undefined)
        run.approvals.set(event.gateId, {
          ...asked,
          decision: event.decision,
          answeredAt: event.at,
        });
      if (!run.working) run.since = event.at;
      run.working = true;
      return;
    }
    case "gate-opened": {
      const request = GateRequest(event.gate.request);
      if (event.gate.type === "approval") {
        if (
          !(request instanceof type.errors) &&
          request.kind === "tool-approval"
        )
          run.approvals.set(event.gate.gateId, {
            runId,
            gateId: event.gate.gateId,
            toolName: request.toolDefinition.name,
            toolArguments: request.toolArguments,
            openedAt: event.at,
          });
        return;
      }
      // An answer gate waits on the person, which is not work.
      rest(run, event.at);
      return;
    }
    case "rested":
    case "ended":
      rest(run, event.at);
      return;
    case "tool-issued": {
      // A turn whose start the fold missed dates from this call.
      if (!run.working) run.since = event.at;
      run.working = true;
      run.lastActivityAt = event.at;
      const subject = subjectOf(event.arguments);
      run.tools = [
        ...run.tools,
        {
          callId: event.callId,
          name: wireToolName(event.name),
          ...(subject ? { subject } : {}),
          running: true,
          at: event.at,
        },
      ].slice(-RECENT_TOOLS);
      const target = subjectOf(event.arguments, TARGET_KEYS, MAX_TARGET);
      run.recent = [
        ...run.recent,
        {
          label: target ? event.name + " " + target : event.name,
          at: event.at,
        },
      ].slice(-RECENT_PROGRESS);
      if (
        WRITE_TOOLS.has(event.name) &&
        typeof event.arguments["path"] === "string"
      )
        run.writing.set(event.callId, event.arguments["path"]);
      if (event.name === REPORT_BLOCKED_TOOL) {
        const block = RunBlock(event.arguments);
        if (!(block instanceof type.errors))
          run.reporting.set(event.callId, block);
      }
      return;
    }
    case "tool-settled": {
      run.lastActivityAt = event.at;
      const call = run.tools.find((tool) => tool.callId === event.callId);
      if (call) call.running = false;
      const path = run.writing.get(event.callId);
      run.writing.delete(event.callId);
      if (path !== undefined && event.isError !== true)
        run.files = [...run.files.filter((file) => file !== path), path];
      const block = run.reporting.get(event.callId);
      run.reporting.delete(event.callId);
      if (block && event.isError !== true) run.block = block;
      return;
    }
    case "turn": {
      if (event.entry.role !== "assistant") return;
      const text = event.entry.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join(" ");
      if (text.trim() !== "") run.said = clip(text, MAX_SAID);
      return;
    }
    default:
      return;
  }
}

/** What a run's log shows of its work so far. */
export type RunSeen = {
  readonly working: boolean;
  readonly since?: string;
  readonly said?: string;
  readonly tools: ActivityTool[];
  /** Absent until the run has started a turn or called a tool. */
  readonly progress?: RunProgress;
  /** What the run reported stopped it, once that report succeeded. */
  readonly block?: typeof RunBlock.infer;
  readonly approvals: readonly SeenApproval[];
};

/**
 * Each run's latest tool calls, assistant text, progress, reported block and tool approvals, folded
 * from its log. A fold is kept per run and only the events past it are read, so polling a long run
 * stays cheap; the log is durable, so a hub restart only costs one fold from the start.
 */
export function createRunActivity(runs: Pick<RunControl, "events">) {
  const folds = new Map<string, Fold>();

  const keep = (runId: string, run: Fold) => {
    folds.delete(runId);
    folds.set(runId, run);
    if (folds.size > MAX_RUNS) {
      const oldest = folds.keys().next().value;
      if (oldest !== undefined) folds.delete(oldest);
    }
  };

  async function folded(
    actor: RunActor,
    record: { readonly runId: string; readonly head: number },
  ) {
    const run = folds.get(record.runId) ?? fresh();
    // A run's log seqs are contiguous, so a page that maps to no event still moves the fold on. The
    // fold stops at the head it was asked for: an event appended since is read on the next poll.
    while (run.next <= record.head) {
      const from = run.next;
      const to = Math.min(from + PAGE, record.head + 1);
      const page = await runs.events(actor, record.runId, {
        from,
        limit: to - from,
      });
      for (const event of page.events)
        if (event.seq < to) apply(run, record.runId, event);
      run.next = to;
    }
    keep(record.runId, run);
    return run;
  }

  return {
    async seen(
      actor: RunActor,
      record: { readonly runId: string; readonly head: number },
    ): Promise<RunSeen> {
      const run = await folded(actor, record);
      const files = run.files;
      return {
        working: run.working,
        ...(run.since ? { since: run.since } : {}),
        ...(run.said ? { said: run.said } : {}),
        tools: run.tools.map(({ name, subject, running, at }) => ({
          name,
          ...(subject ? { subject } : {}),
          running,
          at,
        })),
        ...(run.lastActivityAt
          ? {
              progress: {
                turns: run.turns,
                recent: run.recent.map((call) => call.label),
                filesWritten: files.length,
                files: files
                  .slice(-PROGRESS_FILES)
                  .map((file) => clip(file, MAX_TARGET)),
                lastActivityAt: run.lastActivityAt,
              },
            }
          : {}),
        ...(run.block ? { block: run.block } : {}),
        approvals: [...run.approvals.values()],
      };
    },
  };
}

export type RunActivity = ReturnType<typeof createRunActivity>;
