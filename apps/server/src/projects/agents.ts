import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  AgentClosedError,
  createBuilderAgent,
  createShellTool,
  DEFAULT_MAX_TURNS,
  defineBuilderDirector,
  searchTools,
} from "@corbits-builder/ai";
import {
  savedIn,
  type AgentReview,
  type Concept,
  type Filed,
  type Kept,
} from "@corbits-builder/plugin";
import { formFactorText } from "@corbits-builder/schemas/form-factor";
import { type } from "arktype";
import { isTurnedOff } from "../plugins/settings.ts";
import { lookCommand } from "@corbits-builder/isolation/look";
import type { HostTool, ToolResult } from "@corbits-builder/isolation/tools";
import {
  completeRun,
  failRun,
  made,
  pauseRun,
  workIn,
} from "./agent-output.ts";
import { usageCommand } from "../coordinator/command-handlers.ts";
import { filed, seed, startApp } from "./inputs.ts";
import { agentStartApprovalRefusal } from "./plan.ts";
import type { RunRecord } from "./project.ts";
import { rulesSection, subagentPrompt } from "../coordinator/prompt.ts";
import { reviewIsOn, selfReview } from "./self-review.ts";
import { kindRefusal } from "./session-files.ts";
import {
  AGENTS_FOLDER,
  json,
  need,
  newId,
  refused,
  STATUS_WORD,
  writeBundle,
  type Live,
  type SessionContext,
} from "./shared.ts";
import type { RunBatch } from "./project-types.ts";
import {
  agentSkills,
  discoverSkills,
  SKILLS,
  skillsCommand,
} from "../coordinator/skills.ts";

// The agents the coordinator's execute calls and builder agents start: each started in a sandbox of
// its own on its assignment, put to work, and reported back to the coordinator when it ends or pauses.

export type ActionContext = {
  plugin: string;
  action: string;
  values: string;
  step: string | undefined;
  minutes: number | undefined;
  kind: string | undefined;
};

type Spawn = {
  workflow: string;
  context: ActionContext;
  concept?: Concept;
  // The call's other runs, when one call started several.
  batch?: RunBatch;
  assignment(filed: Filed): string | Promise<string>;
  keep?: ((filed: Filed) => Kept | Promise<Kept>) | undefined;
  // For an agent the coordinator starts itself: the skills it chose and the name of what it makes.
  skills?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  title?: string;
  // When set, aborts if the session stopped after the caller's epoch before launch.
  expectedEpoch?: number;
};

// An agent's minutes when neither its action nor the coordinator gives any.
export const DEFAULT_MINUTES = 15;

// An agent the coordinator starts with its own assignment, outside any plugin.
const GENERIC = {
  plugin: "builder",
  action: "agent",
  workflow: "agent",
  role: "agent",
} as const;
const GENERIC_PROMPT =
  "You do one piece of work for Builder's coordinator. Your assignment says what to make and where.";

const AgentsCall = type({
  operation: "'list' | 'start' | 'continue' | 'stop'",
  "id?": "string",
  "skills?": "string | string[]",
  "kind?": "string",
  "title?": "string",
  "minutes?": "number > 0",
  "note?": "string",
});

// Guards paused runs currently transitioning back to running so concurrent continue calls never double-launch.
const continuing = new Set<string>();

// The concept each run is about to work on, held by run id until the project records it as running.
const reserved = new Map<string, string>();

/** What an agent is: one a plugin declares, or the one the coordinator starts with its own assignment. */
function agentOf(session: SessionContext, workflow: string) {
  if (workflow === GENERIC.workflow)
    return {
      prompt: GENERIC_PROMPT,
      skills: {},
      inputs: null,
      inApp: false,
      designs: false,
      files: undefined,
      fileBeforeDone: false,
      presents: null,
      offline: false,
      review: null,
      role: GENERIC.role,
    };
  const installed = session.catalog.packages.get(workflow);
  if (!installed)
    throw new Error(`${workflow} is not an agent this build can start`);
  const { agent } = installed;
  return {
    prompt: agent.prompt,
    skills: agent.skills,
    inputs: agent.inputs,
    inApp: agent.workspace?.kind === "app",
    designs: agent.workspace?.kind === "design",
    files: agent.files,
    fileBeforeDone: agent.fileBeforeDone,
    presents: agent.presents,
    offline: agent.offline,
    review: agent.review,
    role: installed.role,
  };
}

function buildRunStart(
  runId: string,
  spec: Spawn,
  role: string,
  kind: string | undefined,
  keptRecord: unknown,
  assignment: string,
) {
  return {
    runId,
    plugin: spec.context.plugin,
    action: spec.context.action,
    workflow: spec.workflow,
    role,
    ...(spec.context.step ? { step: spec.context.step } : {}),
    ...(spec.concept?.label ? { concept: spec.concept.label } : {}),
    ...(spec.concept?.formFactors
      ? { formFactors: [...spec.concept.formFactors] }
      : {}),
    ...(spec.concept?.idea ? { idea: spec.concept.idea } : {}),
    ...(spec.batch ? { batch: spec.batch } : {}),
    ...(keptRecord !== undefined ? { record: keptRecord } : {}),
    ...(spec.context.minutes !== undefined
      ? { minutes: spec.context.minutes }
      : {}),
    ...(kind ? { kind } : {}),
    ...(spec.title ? { title: spec.title } : {}),
    assignment,
  };
}

function haltError(session: SessionContext): Error {
  return new Error(session.isClosed ? "session_closed" : "session_stopping");
}

function assertSessionActive(session: SessionContext, epoch: number): void {
  if (session.isClosed) throw new Error("session_closed");
  if (session.isStopping || session.stopEpoch !== epoch) {
    throw new Error("session_stopping");
  }
}

function isRunHalted(
  session: SessionContext,
  runId: string,
  epoch: number,
): boolean {
  return (
    session.isClosed ||
    session.isStopping ||
    session.stopEpoch !== epoch ||
    session.run(runId).status !== "running"
  );
}

const forText = (formFactors: readonly string[] | undefined) =>
  formFactors ? ` for ${formFactors.map(formFactorText).join(" and ")}` : "";

/**
 * Holds a role's concept for one run, or says why not: two runs on one concept file over each other,
 * unless each is for a form factor of its own.
 */
function reserveConcept(
  session: SessionContext,
  runId: string,
  role: string,
  concept: string | undefined,
  formFactors: readonly string[] | undefined,
): string | undefined {
  if (concept === undefined) return undefined;
  const name = `${JSON.stringify(concept)}${forText(formFactors)}`;
  const key = [session.project.id, role, name].join("\0");
  const conflict = `A ${role} is already working on ${name}. Wait for it to report back, or stop it first.`;
  for (const held of reserved.values()) if (held === key) return conflict;
  if (
    session
      .working()
      .some(
        (run) =>
          run.role === role &&
          run.concept === concept &&
          forText(run.formFactors) === forText(formFactors),
      )
  )
    return conflict;
  reserved.set(runId, key);
  return undefined;
}

/**
 * Starts one agent in a sandbox of its own. An agent with an app workspace works in the project's
 * app folder; the coordinator decides which agents work at once.
 */
export async function spawn(
  session: SessionContext,
  spec: Spawn,
): Promise<{ runId: string }> {
  const epoch = spec.expectedEpoch ?? session.stopEpoch;
  assertSessionActive(session, epoch);
  const agent = agentOf(session, spec.workflow);
  const runId = newId("agent");
  if (agent.inApp) {
    const busy = session.acquireAppWriter(
      runId,
      `start ${spec.context.plugin} ${spec.context.action}`,
    );
    if (busy) throw new Error(busy);
  }
  let started = false;
  try {
    const taken = reserveConcept(
      session,
      runId,
      agent.role,
      spec.concept?.label,
      spec.concept?.formFactors,
    );
    if (taken) throw new Error(taken);
    // A publisher's result is always its agent's files kind, such as server_publish, so the save hint names it.
    const kind = spec.context.kind ?? agent.files;
    const root = join(session.project.root, "runs", runId);
    const workspace = agent.inApp ? session.appFolder : join(root, "workspace");
    await mkdir(workspace, { recursive: true });
    const given = filed(session);
    const kept = await spec.keep?.(given);
    if (kept?.values) {
      assertSessionActive(session, epoch);
      await session.project.record({
        type: "values.saved",
        values: kept.values,
      });
    }
    const setUp = agent.inApp ? await startApp(session, root) : "";
    await seed(
      session,
      workspace,
      agent.designs,
      spec.concept,
      agent.inputs,
      agent.inApp,
    );
    const assignment = [
      await spec.assignment(given),
      setUp,
      savedAppLine(session, spec.context, agent.inApp),
      spec.context.values,
    ]
      .filter((part) => part.trim() !== "")
      .join("\n\n");
    assertSessionActive(session, epoch);
    await session.project.record({
      type: "run.started",
      run: buildRunStart(
        runId,
        spec,
        agent.role,
        kind,
        kept?.record,
        assignment,
      ),
    });
    started = true;
    reserved.delete(runId);
    await writeSkills(workspace, {
      ...agentSkills(agent.skills, savedIn(session.project.data.values)),
      ...spec.skills,
    });
    await session.linkAgent(runId, workspace);
    if (isRunHalted(session, runId, epoch)) {
      throw haltError(session);
    }
    await launch(session, runId, assignment, epoch);
    return { runId };
  } catch (cause) {
    reserved.delete(runId);
    if (agent.inApp) session.releaseAppWriter(runId);
    if (
      started &&
      !session.isClosed &&
      session.run(runId).status === "running"
    ) {
      const halted = session.isStopping || session.stopEpoch !== epoch;
      await session.project.record(
        halted
          ? { type: "run.ended", runId, status: "cancelled" }
          : {
              type: "run.ended",
              runId,
              status: "failed",
              error: cause instanceof Error ? cause.message : String(cause),
            },
      );
    }
    throw cause;
  }
}

/** For an action that publishes the app: where the saved app it publishes is. */
function savedAppLine(
  session: SessionContext,
  context: ActionContext,
  inApp: boolean,
) {
  const action = session.catalog.action(context.plugin, context.action);
  const app = session.project.artifact("app")?.versions.at(-1);
  const reads =
    action && "reads" in action.builder ? (action.builder.reads ?? []) : [];
  if (inApp || !app || !reads.includes("stack.production")) return "";
  return `The saved app, version ${String(app.version)}, is in .inputs/app.`;
}

/** Whether the keyless search fallback plugin is installed and enabled in workspace settings. */
export function isSearchFallbackEnabled(session: SessionContext): boolean {
  return (
    session.catalog.installed("search") !== undefined &&
    !isTurnedOff(session.options.access.pluginSettings(), "search")
  );
}

/**
 * Puts a run's agent to work on a message: its assignment, or what to do next once continued. Its
 * plugin's credentials reach it only through the forwarder, whose address is new each launch, so
 * that note goes with the message and not into the stored assignment.
 */
async function launch(
  session: SessionContext,
  runId: string,
  message: string,
  epoch: number,
) {
  await session.refreshModel();
  if (isRunHalted(session, runId, epoch)) {
    throw haltError(session);
  }
  const record = session.run(runId);
  const agent = agentOf(session, record.workflow);
  const root = join(session.project.root, "runs", runId);
  const usageTool: HostTool = {
    name: "usage",
    description:
      "Shows the model and the tokens and time this project has used: coordinator and each agent.",
    inputSchema: { type: "object", properties: {} },
    run: (input) => usageCommand(session, input),
  };
  // The look command reads the target only when called, after it exists.
  const baseTools: HostTool[] = [
    lookCommand(() => sandboxed.target),
    session.previewTool,
    usageTool,
    discoverSkills,
    skillsCommand(session.workspaceOf(record)),
  ];
  const toolsForModel = () => [
    ...searchTools(session.model, {
      fallbackEnabled: isSearchFallbackEnabled(session),
    }),
    ...baseTools,
  ];
  const allowLocalPorts = session.options.forwarder.portsFor(record.plugin);
  const sandboxed = await session.sandbox(
    root,
    toolsForModel,
    session.workspaceOf(record),
    {
      ...(allowLocalPorts.length > 0 ? { allowLocalPorts } : {}),
      ...(agent.offline ? { network: "none" } : {}),
    },
  );
  let access: ReturnType<typeof session.options.forwarder.grant> | undefined;
  const childKey = `${session.project.id}/${runId}`;
  let childBinding:
    | Parameters<typeof session.core.registerChild>[1]
    | undefined;
  let registered = false;
  try {
    if (isRunHalted(session, runId, epoch)) {
      throw haltError(session);
    }
    const { target } = sandboxed;
    access = session.options.forwarder.grant({
      tenantId: session.options.tenantId,
      plugin: record.plugin,
      home: target.paths.home,
      sockets: dirname(target.paths.socket),
      record: (values) =>
        session.project.record({ type: "values.saved", values }),
      values: () => session.project.data.values,
      modelText: (text) => target.modelText(text),
    });
    const close = async () => {
      if (registered) {
        registered = false;
        session.core.unregisterChild(childKey, childBinding);
      }
      await access?.close();
      await sandboxed.close();
    };
    if (access) message = `${message}\n\n${access.note}`;
    message = target.modelText(message);
    const principal = session.actingUserId ?? session.options.userId;
    let outOfTime = false;
    const markOutOfTime = () => {
      outOfTime = true;
    };
    const hooks = {
      shell: (_id: string, command: string) =>
        session.project.record({
          type: "run.activity",
          runId,
          text: `shell ${command.slice(0, 120)}`,
        }),
    };
    const stopAbort = new AbortController();
    // A review of finished work has minutes of its own, whatever the work took.
    let reviewEnds: number | undefined;
    const childDeadline = () => reviewEnds ?? deadline(session, runId);
    const shellTool = createShellTool({
      target,
      hooks,
      deadline: childDeadline,
      signal: () => stopAbort.signal,
      onOutOfTime: markOutOfTime,
    });
    const systemPrompt = () =>
      subagentPrompt(agent.prompt, toolsForModel(), session.project.data.rules);
    const savedCoreRunId = session.coreRunIdOf(runId);
    const prior =
      savedCoreRunId !== undefined
        ? await session.core.readChildStatus(savedCoreRunId)
        : undefined;
    if (isRunHalted(session, runId, epoch)) {
      throw haltError(session);
    }
    const childDirector = defineBuilderDirector({
      id: "child-director",
      systemPrompt,
      model: () => session.model,
      tools: [shellTool],
      deadline: childDeadline,
      onOutOfTime: markOutOfTime,
      maxTurns: (prior?.cycleTurns ?? 0) + DEFAULT_MAX_TURNS,
      rules: () => rulesSection(session.project.data.rules),
      before() {
        if (session.isClosed) {
          return {
            ask: {
              reason: "session_closed",
              message: "Session closed.",
            },
          };
        }
        return undefined;
      },
    });
    childBinding = {
      director: childDirector,
      shellTool,
      isClosing: () => session.isClosed,
    };
    session.core.registerChild(childKey, childBinding);
    registered = true;
    const agentHandle = createBuilderAgent({
      id: "child-director",
      director: session.core.childDirector,
      ...(savedCoreRunId !== undefined ? { runId: savedCoreRunId } : {}),
      onRunStarted: (coreRunId) => session.recordCoreRunId(runId, coreRunId),
      ...(principal !== undefined ? { principal } : {}),
      labels: {
        tenantId: session.options.tenantId,
        workspaceId: session.options.tenantId,
        projectId: session.project.id,
        childKey,
      },
      systemPrompt,
      model: session.model,
      runtime: session.core.runtime,
      isOutOfTime: () => outOfTime,
      hooks,
    });
    let inFlightSend: Promise<unknown> | undefined;
    const cancellableAgent = {
      get runId() {
        return agentHandle.runId;
      },
      director: agentHandle.director,
      send: async (text: string) => {
        const sent = agentHandle.send(text);
        inFlightSend = sent;
        try {
          return await sent;
        } finally {
          if (inFlightSend === sent) inFlightSend = undefined;
        }
      },
      cancel: async (request?: Parameters<typeof agentHandle.cancel>[0]) => {
        try {
          await agentHandle.cancel(request);
        } finally {
          stopAbort.abort();
        }
      },
      close: () => agentHandle.close(),
    };
    let closing: Promise<void> | undefined;
    const live: Live = {
      record,
      agent: cancellableAgent,
      close: () => {
        closing ??= (async () => {
          try {
            stopAbort.abort();
            await agentHandle.close();
            // Wait for any active Core child drive/shell to settle BEFORE unregistering the child director
            // so Core never sees a missing binding and poisons the persisted child run with "child-closed".
            await inFlightSend?.catch(() => {});
          } finally {
            await close();
          }
        })();
        return closing;
      },
    };
    if (isRunHalted(session, runId, epoch)) {
      throw haltError(session);
    }
    session.live.set(runId, live);
    void work(session, live, message, {
      fileBeforeDone: agent.fileBeforeDone,
      presents: agent.presents,
      review: agent.review,
      startReview: (minutes) => {
        reviewEnds = Date.now() + minutes * 60_000;
      },
    });
  } catch (cause) {
    if (registered) {
      registered = false;
      session.core.unregisterChild(childKey, childBinding);
    }
    await access?.close();
    await sandboxed.close();
    throw cause;
  }
}

function deadline(session: SessionContext, runId: string) {
  const run = session.run(runId);
  return run.minutes !== undefined
    ? Date.parse(run.stretchAt) + run.minutes * 60_000
    : undefined;
}

type WorkOptions = {
  fileBeforeDone: boolean;
  presents: string | null;
  review: AgentReview | null;
  startReview(minutes: number): void;
};

async function finishWork(
  session: SessionContext,
  live: Live,
  sent: Awaited<ReturnType<Live["agent"]["send"]>>,
  options: WorkOptions,
  agent: string,
  again: string,
) {
  const { record } = live;
  const { runId } = record;
  if (sent.error !== undefined)
    return failRun(session, runId, agent, again, sent.error);
  if (sent.report.status === "failed") {
    return failRun(
      session,
      runId,
      agent,
      again,
      sent.report.error?.message ?? "Agent run failed.",
    );
  }
  if (sent.report.status === "cancelled") {
    return pauseRun(
      session,
      record,
      agent,
      "it was cancelled before finishing",
      sent.reply.trim() || "(no reply)",
    );
  }
  const wrote = await made(session, record);
  const minutes = String(session.run(runId).minutes ?? DEFAULT_MINUTES);
  let pause: string | undefined;
  if (sent.outOfTime) pause = `its ${minutes} minutes ran out`;
  else if (sent.paused) pause = "it paused for input";
  else if (options.fileBeforeDone && wrote.length === 0)
    pause = "it replied without writing its result";
  if (pause)
    return pauseRun(
      session,
      record,
      agent,
      pause,
      sent.reply.trim() || "(no reply)",
    );
  await completeRun(session, record, agent, again, {
    reply: sent.reply.trim() || "(no reply)",
    wrote,
    presents: options.presents,
  });
}

async function work(
  session: SessionContext,
  live: Live,
  message: string,
  options: WorkOptions,
) {
  const { record, agent: agentHandle } = live;
  const { runId } = record;
  const inApp = session.inApp(record);
  const agent = `Agent ${runId} (${record.plugin} ${record.action}${record.concept ? `, ${record.concept}${forText(record.formFactors)}` : ""})`;
  const again =
    record.workflow === GENERIC.workflow
      ? "start another agent with what to fix"
      : `execute ${record.plugin} ${record.action} again with what to fix`;
  let releasedAppWriter = false;
  const releaseAppWriter = () => {
    if (!inApp || releasedAppWriter) return;
    releasedAppWriter = true;
    session.releaseAppWriter(runId);
  };
  try {
    let sent = await agentHandle.send(message);
    if (session.isClosed) return;
    if (agentHandle.runId !== undefined)
      await session.recordCoreRunId(runId, agentHandle.runId);
    if (session.isClosed || session.run(runId).status !== "running") return;
    const { review } = options;
    if (review !== null && reviewIsOn(session, record, review)) {
      options.startReview(review.minutes);
      sent = await selfReview(session, live, sent, review.message);
      if (session.isClosed || session.run(runId).status !== "running") return;
    }
    // Release the in-memory appWriter slot before finishWork commits run.ended/run.paused:
    // activeAppWriter() still holds runId while run.status === "running", then clears
    // immediately on commit before session.note() wakes the coordinator.
    releaseAppWriter();
    await finishWork(session, live, sent, options, agent, again);
  } catch (cause) {
    // The server closing ends the send; the agent stays running, and reopening the project pauses it.
    if (session.isClosed || cause instanceof AgentClosedError) return;
    releaseAppWriter();
    await failRun(
      session,
      runId,
      agent,
      again,
      cause instanceof Error ? cause.message : String(cause),
    );
  } finally {
    if (session.live.get(record.runId) === live)
      session.live.delete(record.runId);
    try {
      await live.close();
    } finally {
      releaseAppWriter();
    }
  }
}

async function continueAgent(
  session: SessionContext,
  run: RunRecord,
  minutes: number,
  note: string | undefined,
): Promise<ToolResult> {
  const key = `${session.project.id}\0${run.runId}`;
  if (continuing.has(key))
    return refused(`${run.runId} is already continuing.`);
  continuing.add(key);
  try {
    const epoch = session.stopEpoch;
    if (session.isClosed || session.isStopping)
      return refused("The session is stopping.");
    if (run.status !== "paused")
      return refused(
        `${run.runId} is ${STATUS_WORD[run.status]}; only a paused agent continues.`,
      );
    const taken = reserveConcept(
      session,
      run.runId,
      run.role,
      run.concept,
      run.formFactors,
    );
    if (taken) return refused(taken);
    const inApp = session.inApp(run);
    if (inApp) {
      const busy = session.acquireAppWriter(run.runId, `continue ${run.runId}`);
      if (busy) return refused(busy);
    }
    const priorReason = run.pausedReason ?? "Paused.";
    try {
      assertSessionActive(session, epoch);
      await session.project.record({
        type: "run.continued",
        runId: run.runId,
        minutes,
      });
      reserved.delete(run.runId);
      if (isRunHalted(session, run.runId, epoch)) {
        throw haltError(session);
      }
      await launch(
        session,
        run.runId,
        continueMessage(run, minutes, note),
        epoch,
      );
    } catch (cause) {
      if (inApp) session.releaseAppWriter(run.runId);
      if (!session.isClosed && session.run(run.runId).status === "running") {
        const halted = session.isStopping || session.stopEpoch !== epoch;
        await session.project.record(
          halted
            ? { type: "run.ended", runId: run.runId, status: "cancelled" }
            : { type: "run.paused", runId: run.runId, reason: priorReason },
        );
      }
      throw cause;
    }
    return {
      content: `${run.runId} is running for ${String(minutes)} more minutes.`,
      data: { id: run.runId, status: "running", minutes },
    };
  } finally {
    continuing.delete(key);
    reserved.delete(run.runId);
  }
}

export async function agentsCommand(
  session: SessionContext,
  raw: Record<string, unknown>,
): Promise<ToolResult> {
  const call = AgentsCall(raw);
  if (call instanceof type.errors) return refused(call.summary);
  const minutes = call.minutes ?? DEFAULT_MINUTES;
  if (call.operation === "list") {
    const agents = session.project.data.runs.map((run) => ({
      id: run.runId,
      plugin: run.plugin,
      action: run.action,
      ...(run.concept ? { concept: run.concept } : {}),
      ...(run.formFactors ? { formFactors: run.formFactors } : {}),
      status: STATUS_WORD[run.status],
      minutes: run.minutes ?? DEFAULT_MINUTES,
      ...(run.step ? { step: run.step } : {}),
      ...(run.kind ? { kind: run.kind } : {}),
      workIn: workIn(session, run),
      ...(run.lastActivity ? { last: run.lastActivity } : {}),
      ...(run.pausedReason ? { why: run.pausedReason } : {}),
      ...(run.error ? { why: run.error } : {}),
    }));
    return { content: json(agents), data: { agents } };
  }
  if (call.operation === "start") {
    if (!call.id || call.id.trim() === "")
      return refused(
        'Give the assignment: builder agents start "what to make, from what, and where to write it".',
      );
    return startAgent(session, call.id, {
      skills: call.skills,
      kind: call.kind,
      title: call.title,
      minutes,
    });
  }
  const run = session.project.data.runs.find((each) => each.runId === call.id);
  if (!run)
    return refused(
      `No agent ${String(call.id)}. builder agents list shows them.`,
    );
  if (call.operation === "continue")
    return continueAgent(session, run, minutes, call.note);
  if (run.status === "running" || run.status === "paused")
    await session.stopRun(run.runId);
  else
    return {
      content: `${run.runId} is already ${STATUS_WORD[run.status]}.`,
      data: { id: run.runId, status: STATUS_WORD[run.status] },
    };
  return {
    content: `${run.runId} is stopped.`,
    data: { id: run.runId, status: "stopped" },
  };
}

/** Starts an agent on the coordinator's own assignment, with the skills it names. */
async function startAgent(
  session: SessionContext,
  assignment: string,
  given: {
    skills: string | readonly string[] | undefined;
    kind: string | undefined;
    title: string | undefined;
    minutes: number;
  },
): Promise<ToolResult> {
  if (given.kind !== undefined) {
    const wrong = kindRefusal(given.kind);
    if (wrong) return refused(wrong);
  }
  const blocked = agentStartApprovalRefusal(
    session.catalog,
    session.planSteps(),
    session.facts(),
    given.kind,
  );
  if (blocked !== undefined) return refused(blocked);
  const names =
    typeof given.skills === "string"
      ? given.skills
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean)
      : (given.skills ?? []);
  const unknown = names.filter((name) => !SKILLS.has(name));
  if (unknown.length > 0)
    return refused(
      `No skill ${unknown.join(", ")}. builder discover --query "what it needs" finds them.`,
    );
  const { runId } = await spawn(session, {
    workflow: GENERIC.workflow,
    context: {
      plugin: GENERIC.plugin,
      action: GENERIC.action,
      values: "",
      step: undefined,
      minutes: given.minutes,
      kind: given.kind,
    },
    assignment: () => assignment,
    skills: Object.fromEntries(
      names.map((name) => [name, need(SKILLS.get(name)).files]),
    ),
    ...(given.title ? { title: given.title } : {}),
  });
  return {
    content: `Started ${runId}; it reports back when done or paused. Its folder is ${AGENTS_FOLDER}/${runId}/.`,
    data: {
      id: runId,
      status: "running",
      minutes: given.minutes,
      skills: names,
      ...(given.kind ? { kind: given.kind } : {}),
      ...(given.title ? { title: given.title } : {}),
    },
  };
}

// What a paused agent hears when it continues. Its conversation may end before the pause, so its
// task comes again; its workspace holds what it did.
function continueMessage(
  run: RunRecord,
  minutes: number,
  note: string | undefined,
) {
  return [
    `You have ${String(minutes)} more minutes. Your workspace holds what you did so far; carry on from there.`,
    note ?? "",
    run.assignment ? `Your task:\n\n${run.assignment}` : "",
  ]
    .filter((part) => part !== "")
    .join("\n\n");
}

// An agent reads its skills as files: .skills/<skill>/SKILL.md and whatever sits beside it.
async function writeSkills(
  workspace: string,
  skills: Readonly<Record<string, Readonly<Record<string, string>>>>,
) {
  for (const [name, files] of Object.entries(skills))
    await writeBundle(join(workspace, ".skills", name), files);
}
