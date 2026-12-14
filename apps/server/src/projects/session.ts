import { mkdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { agentLoop, type AgentLoop } from "@corbits-builder/ai";
import type { Working } from "@corbits-builder/plugin";
import { BUILDER_NOTE_LEAD, type GivenQuestionAnswer } from "@corbits-builder/schemas/conversation";
import { AgentClosedError } from "@intx/agent";
import { postgresContextStore } from "../db/context-store.ts";
import { env } from "../db/environment.ts";
import { CATALOG, type Catalog } from "../plugins/catalog.ts";
import { serveTarget } from "@corbits-builder/isolation/host";
import { Preview } from "@corbits-builder/isolation/preview-runner";
import { targetSocketPath, type Target, type TargetOptions } from "@corbits-builder/isolation/target";
import { isContainerIsolation, resolveTargetFactory } from "@corbits-builder/isolation/targets";
import type { HostTool } from "@corbits-builder/isolation/tools";
import { activeAppWriter, releaseAppWriter } from "./app-verify.ts";
import { previewCommand } from "./preview.ts";
import { coordinatorTools, savePlan } from "./commands.ts";
import { clearInputsCache, DESIGN_INPUTS, writeInputs } from "./inputs.ts";
import { factsOf, listedArtifacts, planFor, type Cards } from "./plan.ts";
import { buildProjectMap, writeProjectMap } from "./project-map.ts";
import { Project, projectRoot, unhandled, type Input, type RunRecord } from "./project.ts";
import { coordinatorPrompt, persona, rulesSection } from "./prompt.ts";
import {
  approvalPreferencesSection,
  approveShownArtifact,
  inboxText,
  openContainerSandbox,
  preferenceValues,
  restartNote,
  resumeQuestionAnswer,
  validateShownArtifacts,
} from "./session-helpers.ts";
import { AGENTS_FOLDER, json, need, now, type Live, type SessionContext, type SessionOptions } from "./shared.ts";

function projectDenyRead(dataDirectory: string, projectRoot: string): readonly string[] {
  return [...new Set([homedir(), dataDirectory, dirname(projectRoot)])];
}

/**
 * One open project: Builder's coordinator as an agent on the host whose tools are commands in its
 * sandbox, and the agents its execute calls start, each in a sandbox of its own. The coordinator's
 * commands, the agents and the files it saves live in ./session, each reading the project here.
 */
export class Session implements SessionContext {
  readonly live = new Map<string, Live>();
  // The coordinator's turn under way, while it has one.
  private turn: Promise<void> | undefined;
  // Aborted when the person stops the coordinator's active turn.
  private turnAbort: AbortController | undefined;
  // The inputs the coordinator's turn under way has read, marked handled when it ends.
  private taken = new Set<number>();
  // Shared in-flight stop promise so concurrent stop() calls serialize cleanly.
  private stopping: Promise<void> | undefined;
  private stopCutoffSeq = 0;
  // Once closed, the session refuses further turns, notes, and messages.
  private closed = false;
  // Question IDs currently being answered, preventing concurrent double-answer or double-rerun.
  private answering = new Set<string>();
  private lastSentMapHash = "";
  private actingUserId: string | undefined;
  private coordinator!: AgentLoop;
  coordinatorTarget!: Target;
  private closeCoordinator!: () => Promise<void>;
  readonly catalog: Catalog = CATALOG;
  // The project's code: the one folder every agent with an app workspace works in.
  readonly appFolder: string;
  readonly cacheDir: string;
  readonly coordinatorWorkspace: string;
  readonly preview: Preview;
  readonly previewTool: HostTool;

  private constructor(
    readonly project: Project,
    readonly options: SessionOptions,
  ) {
    this.actingUserId = options.userId;
    this.appFolder = join(project.root, "app");
    this.cacheDir = join(project.root, ".cache");
    this.coordinatorWorkspace = join(project.root, "coordinator", "workspace");
    this.preview = new Preview({
      folder: this.appFolder,
      root: project.root,
      values: () => project.data.values,
      denyRead: projectDenyRead(options.dataDirectory, project.root),
      cacheDir: this.cacheDir,
    });
    this.previewTool = previewCommand(this);
  }

  static async open(id: string, options: SessionOptions): Promise<Session> {
    const project = await Project.open(id, projectRoot(options.dataDirectory, id));
    const session = new Session(project, options);
    // The turns the server stopped in are lost; what they were handling comes back in one note.
    const lost = unhandled(project.history());
    for (const input of lost) await project.emit({ type: "handled", of: input.seq });
    const interrupted = project.data.runs.filter(({ status }) => status === "running");
    for (const run of interrupted) await project.record({ type: "run.paused", runId: run.runId, reason: "The server restarted." });
    await session.startCoordinator();
    const note = restartNote(lost, interrupted);
    if (note) await session.note(note);
    return session;
  }

  /**
   * The coordinator works in its own folder, where it changes the project's app at ./app and reads
   * each agent's folder at ./agents/<id>, which it cannot change.
   */
  private async startCoordinator() {
    const root = join(this.project.root, "coordinator");
    const runs = join(this.project.root, "runs");
    const tools = coordinatorTools(this);
    await mkdir(this.appFolder, { recursive: true });
    await mkdir(runs, { recursive: true });
    const { target, close } = await this.sandbox(root, tools, this.coordinatorWorkspace, {
      writable: [this.appFolder],
      readable: [runs],
    });
    this.coordinatorTarget = target;
    await target.link("app", this.appFolder);
    for (const run of this.project.data.runs) await this.linkAgent(run.runId, this.workspaceOf(run));
    const initialPrefs = this.options.access.preferences(this.actingUserId);
    const basePrompt = coordinatorPrompt(
      tools,
      persona()
        .fromValues(preferenceValues(initialPrefs))
        .fromValues(this.project.data.values)
        .fromRules(this.project.data.rules)
        .settings(),
    );
    const initialApprovals = approvalPreferencesSection(initialPrefs);
    this.coordinator = agentLoop({
      id: "coordinator",
      systemPrompt: initialApprovals ? `${basePrompt}\n\n${initialApprovals}` : basePrompt,
      target,
      model: this.options.model,
      home: join(root, "agent"),
      storage: postgresContextStore(`${this.project.id}:coordinator`),
      rules: () => {
        const currentPrefs = this.options.access.preferences(this.actingUserId);
        const section = rulesSection(this.project.data.rules, {
          ...preferenceValues(currentPrefs),
          ...this.project.data.values,
        });
        const approvals = approvalPreferencesSection(currentPrefs);
        return [section, approvals].filter((part) => part !== "").join("\n\n");
      },
      hooks: {
        live: (event) => this.project.live(event),
        said: (text) => this.project.emit({ type: "message", from: "builder", text }),
        shell: (id, command) => this.project.emit({ type: "shell", id, command }),
        shellDone: (id, output, code) => this.project.emit({ type: "shell-done", id, output, code }),
        error: (text) => this.project.emit({ type: "error", text }),
        heard: () => this.arrived(),
      },
    });
    this.closeCoordinator = close;
  }

  linkAgent(runId: string, workspace: string) {
    return this.coordinatorTarget.link(join(AGENTS_FOLDER, runId), workspace);
  }

  /** A workspace, home and tool socket for one agent, sandboxed so it reaches only its own folder. */
  async sandbox(
    root: string,
    tools: readonly HostTool[],
    workspace = join(root, "workspace"),
    reach: Pick<TargetOptions, "writable" | "readable"> = {},
  ): Promise<{ target: Target; close: () => Promise<void> }> {
    const mode = env.BUILDER_ISOLATION ?? "seatbelt";
    const create = resolveTargetFactory(mode);
    const paths = {
      workspace,
      home: join(root, "home"),
      bin: join(root, "bin"),
      state: join(root, "state"),
      socket: targetSocketPath(join(tmpdir(), "bsock"), `${String(Bun.hash(root)).slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`),
    };
    if (isContainerIsolation(mode)) {
      return openContainerSandbox(create, tools, {
        paths,
        commands: ["builder"],
        denyRead: projectDenyRead(this.options.dataDirectory, this.project.root),
        cacheDir: this.cacheDir,
        ...reach,
      });
    }
    const token = crypto.randomUUID();
    const target = await create({
      paths,
      commands: ["builder"],
      token,
      denyRead: projectDenyRead(this.options.dataDirectory, this.project.root),
      cacheDir: this.cacheDir,
      ...reach,
    });
    const host = await serveTarget(paths.socket, token, () => tools, (text) => target.modelText(text));
    return {
      target,
      close: async () => {
        await target.close?.();
        await host.stop();
        await rm(dirname(paths.socket), { recursive: true, force: true });
      },
    };
  }

  /**
   * Hands the coordinator everything in its inbox as one message once it has no turn under way, and
   * marks all of it handled when that turn ends; what arrives meanwhile reaches it at its next command.
   */
  private deliver() {
    if (this.closed || this.stopping !== undefined || this.turn) return;
    const inputs = unhandled(this.project.history());
    if (inputs.length === 0) return;
    this.turn = (async () => {
      let open = false;
      try {
        open = await this.take(inputs);
      } finally {
        this.turn = undefined;
      }
      if (open) this.deliver();
    })();
  }

  /** One coordinator turn on these inputs; false when the server closed it or the person stopped it. */
  private async take(inputs: readonly Input[]): Promise<boolean> {
    const initial = inputs.map((input) => input.seq);
    this.taken = new Set(initial);
    const abort = new AbortController();
    this.turnAbort = abort;
    let failed = false;
    try {
      await writeInputs(this, this.coordinatorWorkspace, DESIGN_INPUTS, true);
      const map = buildProjectMap({
        data: this.project.data,
        planSteps: this.planSteps(),
        openQuestions: this.project.openQuestions(),
        preview: await this.preview.state(),
      });
      await writeProjectMap(this.coordinatorWorkspace, map.markdown);
      if (abort.signal.aborted) {
        const stopped = [...this.taken];
        this.taken.clear();
        for (const seq of stopped) await this.project.emit({ type: "handled", of: seq });
        return false;
      }
      const mapPrefix = map.hash !== this.lastSentMapHash ? `${map.compact}\n\n` : "";
      this.lastSentMapHash = map.hash;
      const sent = await this.coordinator.send(`${mapPrefix}${inboxText(inputs)}`, {
        onTextDelta: (delta) => this.project.live({ type: "message.delta", text: delta }),
      });
      if (sent.error !== undefined) failed = true;
    } catch (cause) {
      if (cause instanceof AgentClosedError) {
        const stopped = abort.signal.aborted ? [...this.taken] : [];
        this.taken.clear();
        for (const seq of stopped) await this.project.emit({ type: "handled", of: seq });
        return false;
      }
      failed = true;
      await this.project.emit({ type: "error", text: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      if (this.turnAbort === abort) this.turnAbort = undefined;
    }
    // On a failed turn, mark only the initial inputs handled so fresh mid-turn user inputs are not dropped.
    const toHandle = failed ? initial : [...this.taken];
    this.taken.clear();
    for (const seq of toHandle) await this.project.emit({ type: "handled", of: seq });
    return true;
  }

  /** What reached the inbox since the turn under way began, so the person never waits on a turn. */
  private async arrived(): Promise<string | undefined> {
    const fresh = unhandled(this.project.history()).filter((input) => !this.taken.has(input.seq));
    if (fresh.length === 0) return undefined;
    for (const input of fresh) this.taken.add(input.seq);
    return inboxText(fresh);
  }

  /** Builder reporting to the coordinator; a note that does not wake it waits in the inbox for its next turn. */
  async note(text: string, wakes = true) {
    if (this.closed) return;
    // An agent's reply and an error may name host paths; the coordinator reads them as it sees them.
    await this.project.emit({ type: "note", text: `${BUILDER_NOTE_LEAD}${this.coordinatorTarget.modelText(text)}` });
    if (wakes) this.deliver();
  }

  async tell(text: string) {
    if (this.closed) return;
    await this.project.emit({ type: "message", from: "person", text });
    this.deliver();
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.turnAbort?.abort();
    const liveEntries = [...this.live.entries()];
    await Promise.all(liveEntries.map(([, run]) => run.close()));
    for (const [runId] of liveEntries) releaseAppWriter(this, runId);
    const activeWriter = activeAppWriter(this);
    if (activeWriter !== undefined) releaseAppWriter(this, activeWriter);
    await this.preview.close();
    await this.coordinator.stop();
    if (this.turn) await this.turn.catch(() => {});
    await this.closeCoordinator();
    clearInputsCache(this.coordinatorWorkspace);
  }

  // ---- What the plugin host reads of the project -------------------------------------------

  listed() {
    return listedArtifacts(this.project.data);
  }

  facts() {
    return factsOf(this.project.data, this.options.access.preferences(this.actingUserId));
  }

  /** The plan as the person and the coordinator see it, worked out from what the project records. */
  planSteps(cards: Cards = this.cards()) {
    return planFor(this.catalog, this.project.data, cards);
  }

  openScreens() {
    return this.project.openQuestions().flatMap(({ asked }) => ("plugin" in asked ? [{ plugin: asked.plugin, action: asked.action }] : []));
  }

  cards(): Cards {
    const answered = new Set(this.project.history().flatMap((event) => (event.type === "answer" ? [event.id] : [])));
    const screens = this.project.history().flatMap((event) =>
      event.type === "question" && answered.has(event.question.id) && "plugin" in event.question.asked
        ? [{ plugin: event.question.asked.plugin, action: event.question.asked.action }]
        : [],
    );
    return { open: this.openScreens(), answered: screens };
  }

  setActingUser(userId: string) {
    this.actingUserId = userId;
  }

  isPrivateValue(name: string): boolean {
    return this.catalog.values.get(name)?.private === true || /(?:claimurl|secret|token)/i.test(name);
  }

  values(names: readonly string[], options?: { includePrivate?: boolean }) {
    const includePrivate = options?.includePrivate ?? true;
    return Object.fromEntries(
      names.map((name) => [
        name,
        !includePrivate && this.isPrivateValue(name) ? null : (this.project.data.values[name] ?? null),
      ]),
    );
  }

  working(): Working[] {
    return this.project.data.runs
      .filter((run) => run.status === "running")
      .map((run) => ({ runId: run.runId, role: run.role, state: run.state, ...(run.concept ? { concept: run.concept } : {}) }));
  }

  /**
   * The person's answer to an open question. A screen's answer saves what it writes and records
   * what it approves before the coordinator hears it, as Builder's answers route does.
   */
  async answer(id: string, given: GivenQuestionAnswer) {
    if (this.closed) throw new Error("session_closed");
    if (this.answering.has(id)) throw new Error("question_not_open");
    const question = this.project.openQuestions().find((open) => open.id === id);
    if (!question) throw new Error("question_not_open");
    this.answering.add(id);
    try {
      const { asked } = question;
      let heard = "";
      if ("plugin" in asked && "output" in given) {
        const screen = this.catalog.screens.find((each) => each.plugin === asked.plugin && each.action === asked.action);
        if (!screen) throw new Error(`${asked.plugin} ${asked.action} is not installed`);
        const answered = screen.answer(given.output, asked.input);
        if (!answered.ok) throw new Error(`refused: ${answered.text}`);
        await validateShownArtifacts(this.project, answered.approves);
        if (Object.keys(answered.values).length > 0) await this.project.record({ type: "values.saved", values: answered.values });
        for (const shown of answered.approves) await approveShownArtifact(this.project, shown);
        const steps = this.project.data.plan?.steps ?? [];
        const declined = steps.find((step) => !step.skipped && "plugin" in step && step.plugin === screen.plugin && step.action === screen.action);
        if (answered.declines && declined) {
          const skipped = { by: "person" as const, why: "They declined it.", at: now() };
          await savePlan(this, steps.map((step) => (step === declined ? { ...step, skipped } : step)));
        }
        heard = `The person answered the ${screen.name} screen: ${json(given.output)}`;
      } else if ("answers" in given) heard = `The person answered: ${json(given.answers)}`;
      else if ("reply" in given) heard = `The person replied instead of answering: ${given.reply}`;
      else heard = `The person answered: ${json(given)}`;
      await this.project.emit({ type: "answer", id, answer: given });
      if (question.resume !== undefined) {
        const resumed = await resumeQuestionAnswer(this, question.resume, given);
        if (resumed) heard += `\n\n${resumed}`;
      }
      await this.note(heard);
    } finally {
      this.answering.delete(id);
    }
  }

  // ---- The project's agents ----------------------------------------------------------------

  /** Stops the active coordinator turn and any running specialist agents. */
  stop(): Promise<void> {
    const latestSeq = this.project.history().at(-1)?.seq ?? 0;
    this.stopCutoffSeq = Math.max(this.stopCutoffSeq, latestSeq);
    if (this.stopping !== undefined) return this.stopping;
    const inflight = (async () => {
      try {
        this.turnAbort?.abort();
        const activeRunIds = new Set([
          ...this.live.keys(),
          ...this.project.data.runs.filter((run) => run.status === "running").map((run) => run.runId),
        ]);
        await Promise.all([...activeRunIds].map((runId) => this.stopRun(runId)));
        await this.coordinator.stop();
        if (this.turn) await this.turn;
        const cutoff = this.stopCutoffSeq;
        for (const input of unhandled(this.project.history())) {
          if (input.seq <= cutoff) await this.project.emit({ type: "handled", of: input.seq });
        }
      } finally {
        this.stopping = undefined;
      }
      this.deliver();
    })();
    this.stopping = inflight;
    return inflight;
  }

  async stopRun(runId: string, options?: { notify?: boolean }) {
    const run = this.project.data.runs.find((each) => each.runId === runId);
    const wasActive = run !== undefined && (run.status === "running" || run.status === "paused");
    const live = this.live.get(runId);
    try {
      await this.project.record({ type: "run.ended", runId, status: "cancelled" });
      if (live) await live.close();
    } finally {
      releaseAppWriter(this, runId);
    }
    if (options?.notify && wasActive) {
      await this.note(`The person stopped agent ${runId} (${run.plugin} ${run.action}).`, true);
    }
  }

  run(runId: string): RunRecord {
    return need(this.project.data.runs.find((run) => run.runId === runId));
  }

  inApp(run: RunRecord) {
    const installed = this.catalog.packages.get(run.workflow);
    return installed !== undefined && "agent" in installed && installed.agent.workspace?.kind === "app";
  }

  workspaceOf(run: RunRecord) {
    return this.inApp(run) ? this.appFolder : join(this.project.root, "runs", run.runId, "workspace");
  }
}
