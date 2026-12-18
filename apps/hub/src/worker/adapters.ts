// What the agents' modules ask the worker: whether a specialist's reply may stand (its workspace's
// finish check passed after its last change, its document is filed, and its plugin's done checks
// pass on the project as saved, which the report carries for the run's log), and what the model a
// call is bound to allows.
import type {
  AgentAdapters,
  BoundModel,
  FinishCheckReport,
  RunRef,
} from "@corbits-builder/agent-runtime";
import type { ProviderBinding } from "@corbits-builder/inference-providers";
import type { ModelBinding } from "@corbits-builder/worker-host";
import type { Agent, Catalog } from "@corbits-builder/plugin-host/catalog";
import type {
  ConversationEntry,
  TurnBlock,
} from "@corbits-builder/run-control";
import type { DoneChecks as DoneChecksResult } from "@corbits-builder/schemas/activity";
import { isNonAppPath } from "@corbits-builder/schemas/app-files";
import {
  accessRefused,
  readCheckDetail,
  type CheckDetail,
  type DoneChecksCall,
} from "@corbits-builder/schemas/check-detail";
import {
  DONE_CHECK_HOLDS,
  FINISH_CHECK_HOLDS,
  NOT_FILED_HOLDS,
} from "../config/checks.ts";
import type { HubServices } from "../services.ts";
import { projectOf } from "../runs/labels.ts";

/**
 * Runs a plugin's done checks against the project as saved, for a run that reads the results
 * itself, so the coordinator is not also told of them; unrun while the run's work has not reached
 * the project.
 */
export interface DoneChecks {
  run(
    run: RunRef,
    projectId: string,
    call: typeof DoneChecksCall.infer,
  ): Promise<DoneChecksResult>;
}

export type AdapterServices = Pick<HubServices, "runs" | "access"> & {
  readonly checks: DoneChecks;
};

const WRITE_TOOLS = new Set(["write_file", "edit_file"]);
const FILING_TOOLS = new Set(["write_artifact", "file_package"]);
// A shell command that may write a file: a redirect that is not to /dev/null, or a writing tool.
const SHELL_WRITE =
  /(?<![0-9&])>>?\s*(?!&|\/dev\/null)\S|\b(tee|sed\s+-i|mv|cp|rm|touch)\b/;

type TaskCall = {
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  /** A call with no result yet counts as failed. */
  readonly isError: boolean;
  readonly check: CheckDetail | undefined;
};

/**
 * The calls of the run's task, newest first. A specialist's task is its assignment, so it starts at
 * the run's start: turns before it are an earlier run's, carried over on resume. A message a person
 * sent later starts a task of its own.
 */
function taskCalls(
  entries: readonly ConversationEntry[],
  startedAt: string,
): TaskCall[] {
  const started = Date.parse(startedAt);
  let from = entries.findIndex((entry) => Date.parse(entry.at) >= started);
  if (from === -1) return [];
  const sent = entries.findLastIndex(
    (entry) => entry.role === "user" && entry.inputId !== undefined,
  );
  from = Math.max(from, sent);
  const results = new Map<
    string,
    Extract<TurnBlock, { type: "tool_result" }>
  >();
  const calls: TaskCall[] = [];
  for (const entry of entries.slice(from).toReversed()) {
    for (const block of entry.content.toReversed()) {
      if (block.type === "tool_result") results.set(block.callId, block);
      if (block.type !== "tool_call") continue;
      const result = results.get(block.id);
      calls.push({
        name: block.name,
        arguments: block.arguments,
        isError: result === undefined || result.isError === true,
        check: readCheckDetail(result?.detail),
      });
    }
  }
  return calls;
}

// Whether a call refused for access answered the reply's model call: the run's authority is gone,
// so holding the reply would only repeat the refusal.
function refusedBeforeReply(entries: readonly ConversationEntry[]): boolean {
  for (const entry of entries.slice(0, -1).toReversed()) {
    if (entry.role === "assistant") return false;
    if (
      entry.content.some(
        (block) => block.type === "tool_result" && accessRefused(block.detail),
      )
    )
      return true;
  }
  return false;
}

function modifiesAppFiles(call: TaskCall): boolean {
  const path = call.arguments["path"];
  if (WRITE_TOOLS.has(call.name))
    return !isNonAppPath(typeof path === "string" ? path : undefined);
  const command = call.arguments["command"];
  return (
    call.name === "run_shell" &&
    typeof command === "string" &&
    SHELL_WRITE.test(command)
  );
}

function finishCheckState(
  calls: readonly TaskCall[],
): "done" | "unrun" | "failed" | "changed" {
  let changed = false;
  for (const call of calls) {
    if (call.check !== undefined) {
      if (call.isError || !call.check.checkPassed) return "failed";
      return changed ? "changed" : "done";
    }
    if (modifiesAppFiles(call)) changed = true;
  }
  return changed ? "unrun" : "done";
}

// Filed since the last change to the app: a document written, or a design checked and filed.
function filedSinceChange(calls: readonly TaskCall[]): boolean {
  for (const call of calls) {
    if (!call.isError && (FILING_TOOLS.has(call.name) || call.check?.filed))
      return true;
    if (modifiesAppFiles(call)) return false;
  }
  return false;
}

/**
 * The agent that plays a role. Plugins sharing a handle may each declare it; any of them
 * describes the same workspace, tools and checks for the role.
 */
export function agentPlaying(
  catalog: Catalog,
  role: string,
): Agent | undefined {
  for (const agent of catalog.agents.values())
    if (agent.role.name === role) return agent;
  return undefined;
}

/** The check a workspace's last change must pass before a reply stands, by workspace kind. */
export type WorkspaceChecks = { readonly app: string; readonly design: string };

// A provider with no prompt cache compacts at this share of its window, and its cache never goes
// cold. The bound travels through the run's log as JSON, which has no Infinity.
const UNCACHED_COMPACT_AT = 0.6;
const NEVER_COLD_MS = Number.MAX_SAFE_INTEGER;

/** What the agent's compaction reads of the model a call is bound to. */
export function boundModelOf(binding: ProviderBinding): BoundModel {
  const { contextTokens, maxOutputTokens, promptCache: cache } = binding.limits;
  return {
    kind: binding.kind,
    model: binding.model,
    contextTokens,
    softCapTokens:
      cache === undefined
        ? Math.floor(contextTokens * UNCACHED_COMPACT_AT)
        : Math.min(cache.softCapTokens, contextTokens - maxOutputTokens),
    cacheTtlMs: cache?.ttlMs ?? NEVER_COLD_MS,
    ...(binding.routineEffort === undefined
      ? {}
      : { routineEffort: binding.routineEffort }),
  };
}

export function agentAdapters(
  services: AdapterServices,
  models: ModelBinding,
  catalog: Catalog,
  workspaceChecks: WorkspaceChecks,
): AgentAdapters {
  // What the plugin's done checks came to, and the hold they make when one failed or has not run.
  const doneChecks = async (
    run: RunRef,
    call: typeof DoneChecksCall.infer,
  ): Promise<{ result: DoneChecksResult; hold?: string }> => {
    const { plugin, checks } = call;
    const result = await services.checks.run(run, projectOf(run), call);
    if (!("results" in result))
      return {
        result,
        hold: DONE_CHECK_HOLDS.unrun(
          checks.map((check) => `${plugin} ${check}`).join(", "),
          result.unrun,
        ),
      };
    const failures = result.results
      .filter((ran) => ran.result === "fail")
      .map((ran) =>
        DONE_CHECK_HOLDS.failure(plugin, { ...ran, action: ran.check }),
      );
    return failures.length === 0
      ? { result }
      : { result, hold: DONE_CHECK_HOLDS.failed(failures) };
  };

  return {
    async finishChecks(run, request): Promise<FinishCheckReport> {
      const actor = services.access.actorForRun(run);
      const [record, entries] = await Promise.all([
        services.runs.status(actor, run.runId),
        services.runs.conversation(actor, run.runId),
      ]);
      if (refusedBeforeReply(entries))
        return { accessRefused: true, holds: [] };
      const agent = agentPlaying(catalog, request.role);
      const calls = taskCalls(entries, record.startedAt);
      const check =
        agent?.workspace?.kind === "design"
          ? workspaceChecks.design
          : workspaceChecks.app;
      const hold = (reason: string): FinishCheckReport => ({
        accessRefused: false,
        holds: [{ reason }],
      });
      if (request.checkBeforeDone) {
        const state = finishCheckState(calls);
        if (state !== "done") return hold(FINISH_CHECK_HOLDS[state](check));
      }
      if (request.fileBeforeDone && !filedSinceChange(calls)) {
        return hold(
          request.checkBeforeDone
            ? NOT_FILED_HOLDS.design(check)
            : NOT_FILED_HOLDS.document,
        );
      }
      const plugin = agent?.done?.plugin;
      if (request.done.length === 0 || plugin === undefined)
        return { accessRefused: false, holds: [] };
      const call = { plugin, checks: [...request.done] };
      const ran = await doneChecks(run, call);
      return {
        accessRefused: false,
        holds: ran.hold === undefined ? [] : [{ reason: ran.hold }],
        doneChecks: { call, result: ran.result },
      };
    },
    async boundModel(run, source, signal) {
      return boundModelOf(await models.bind(run, { sourceId: source }, signal));
    },
  };
}
