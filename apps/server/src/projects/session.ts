import { mkdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  AgentClosedError,
  createBuilderAgent,
  createModelInference,
  createShellTool,
  defineBuilderDirector,
  type BuilderAgent,
  type Inference,
  type LocalRuntime,
  type TokenUsage,
} from "@corbits-builder/ai";
import type { Working } from "@corbits-builder/plugin";
import {
  BUILDER_NOTE_LEAD,
  type GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import {
  openCoreRuntime,
  totalUsage,
  type CoreRuntimeHandle,
} from "../core/runtime.ts";
import { currentVault } from "../credentials/vault.ts";
import { env } from "../db/environment.ts";
import { CATALOG, type Catalog } from "../plugins/catalog.ts";
import { createSandboxIsolation } from "@corbits-builder/isolation/core";
import { serveTarget } from "@corbits-builder/isolation/host";
import { Preview } from "@corbits-builder/isolation/preview-runner";
import {
  targetSocketPath,
  type Target,
  type TargetOptions,
} from "@corbits-builder/isolation/target";
import {
  isContainerIsolation,
  resolveTargetFactory,
  usesHttpBridge,
} from "@corbits-builder/isolation/targets";
import type { HostTool } from "@corbits-builder/isolation/tools";
import { activeAppWriter, releaseAppWriter } from "./app-verify.ts";
import { previewCommand } from "./preview.ts";
import { coordinatorTools, savePlan } from "../coordinator/commands.ts";
import { clearInputsCache, DESIGN_INPUTS, writeInputs } from "./inputs.ts";
import { factsOf, listedArtifacts, planFor, type Cards } from "./plan.ts";
import { buildProjectMap, writeProjectMap } from "./project-map.ts";
import {
  Project,
  projectRoot,
  unhandled,
  type Input,
  type RunRecord,
} from "./project.ts";
import {
  coordinatorPrompt,
  persona,
  rulesSection,
} from "../coordinator/prompt.ts";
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
import {
  AGENTS_FOLDER,
  json,
  need,
  now,
  type Live,
  type SessionContext,
  type SessionOptions,
} from "./shared.ts";

function projectDenyRead(
  dataDirectory: string,
  projectRoot: string,
): readonly string[] {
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
  // Once closed, the session refuses further turns, notes, and messages.
  private closed = false;
  get isClosed(): boolean {
    return this.closed;
  }
  get isStopping(): boolean {
    return this.stopping !== undefined;
  }
  // Question IDs currently being answered, preventing concurrent double-answer or double-rerun.
  private answering = new Set<string>();
  private lastSentMapHash = "";
  private _actingUserId: string | undefined;
  get actingUserId(): string | undefined {
    return this._actingUserId;
  }
  private liveIntentId: string | undefined;
  private liveText = "";
  private liveThinking = "";
  private coreHandle!: CoreRuntimeHandle;
  get coreRuntime(): LocalRuntime {
    return this.coreHandle.runtime;
  }
  private coordinator!: BuilderAgent;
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
    this._actingUserId = options.userId;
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
    const project = await Project.open(
      id,
      projectRoot(options.dataDirectory, id),
    );
    const session = new Session(project, options);
    // Initialize coordinator before marking recovery state so a failed startup leaves the log untouched.
    await session.startCoordinator();
    // The turns the server stopped in are lost; what they were handling comes back in one note.
    const lost = unhandled(project.history());
    for (const input of lost)
      await project.emit({ type: "handled", of: input.seq });
    const interrupted = project.data.runs.filter(
      ({ status }) => status === "running",
    );
    for (const run of interrupted)
      await project.record({
        type: "run.paused",
        runId: run.runId,
        reason: "The server restarted.",
      });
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
    const { target, close } = await this.sandbox(
      root,
      tools,
      this.coordinatorWorkspace,
      {
        writable: [this.appFolder],
        readable: [runs],
      },
    );
    this.coordinatorTarget = target;
    await target.link("app", this.appFolder);
    for (const run of this.project.data.runs)
      await this.linkAgent(run.runId, this.workspaceOf(run));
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
    const systemPrompt = initialApprovals
      ? `${basePrompt}\n\n${initialApprovals}`
      : basePrompt;
    const rules = () => {
      const currentPrefs = this.options.access.preferences(this.actingUserId);
      const section = rulesSection(this.project.data.rules, {
        ...preferenceValues(currentPrefs),
        ...this.project.data.values,
      });
      const approvals = approvalPreferencesSection(currentPrefs);
      return [section, approvals].filter((part) => part !== "").join("\n\n");
    };
    const coordinatorSignal = () => this.turnAbort?.signal;
    const hooks = {
      said: (text: string) =>
        this.turnAbort?.signal.aborted
          ? Promise.resolve()
          : this.project.emit({ type: "message", from: "builder", text }),
      shell: (id: string, command: string) =>
        this.project.emit({ type: "shell", id, command }),
      shellDone: (id: string, output: string, code: number) =>
        this.project.emit({ type: "shell-done", id, output, code }),
      error: (text: string) =>
        this.turnAbort?.signal.aborted
          ? Promise.resolve()
          : this.project.emit({ type: "error", text }),
      heard: () => this.arrived(),
    };
    const coordinatorDirector = defineBuilderDirector({
      id: "coordinator",
      systemPrompt,
      model: this.options.model,
      tools: [createShellTool({ target, hooks, signal: coordinatorSignal })],
      rules,
    });
    const baseInference = createModelInference(this.options.model, {
      onDelta: (delta, context) => {
        if (
          context.directorRef !== "coordinator" ||
          this.turnAbort?.signal.aborted
        )
          return;
        if (context.intentId !== this.liveIntentId) {
          this.liveIntentId = context.intentId;
          this.liveText = "";
          this.liveThinking = "";
          this.project.live({ type: "inference.start" });
        }
        if (delta.type === "text" && delta.text !== "") {
          this.liveText += delta.text;
          this.project.live({
            type: "inference.text.delta",
            data: {
              partial: {
                text: this.liveText,
                ...(this.liveThinking !== ""
                  ? { thinking: this.liveThinking }
                  : {}),
              },
            },
          });
        } else if (delta.type === "thinking" && delta.thinking !== "") {
          this.liveThinking += delta.thinking;
          this.project.live({
            type: "inference.text.delta",
            data: {
              partial: {
                ...(this.liveText !== "" ? { text: this.liveText } : {}),
                thinking: this.liveThinking,
              },
            },
          });
        }
      },
    });
    const inference: Inference = {
      complete: async (input, context, signal) => {
        const extra =
          context.directorRef === "coordinator"
            ? this.turnAbort?.signal
            : undefined;
        if (extra?.aborted) {
          return {
            ok: false,
            error: {
              code: "aborted",
              message: "Stopped by user.",
              retryable: false,
            },
          };
        }
        const combined = extra ? AbortSignal.any([signal, extra]) : signal;
        try {
          return await baseInference.complete(input, context, combined);
        } catch (cause) {
          if (extra?.aborted) {
            return {
              ok: false,
              error: {
                code: "aborted",
                message: "Stopped by user.",
                retryable: false,
              },
            };
          }
          throw cause;
        }
      },
    };
    const vault = currentVault();
    const coreDbOptions =
      this.options.coreDbPath !== undefined
        ? { dbPath: this.options.coreDbPath }
        : env.BUILDER_DB_PATH === ":memory:"
          ? { dbPath: ":memory:" }
          : { dataDirectory: this.options.dataDirectory };
    const isolationMode = env.BUILDER_ISOLATION;
    const isolation = createSandboxIsolation({
      cwd: this.coordinatorWorkspace,
      ...(isolationMode && isContainerIsolation(isolationMode)
        ? { mode: isolationMode }
        : {}),
    });
    this.coreHandle = openCoreRuntime({
      ...coreDbOptions,
      tenantId: this.options.tenantId,
      ...(vault ? { vault } : {}),
      ...(this.options.coreAccess ? { access: this.options.coreAccess } : {}),
      inference,
      isolation,
      directors: [coordinatorDirector],
    });
    const savedRunId = this.coreRunIdOf("coordinator");
    let resumeRunId: string | undefined;
    if (savedRunId !== undefined) {
      try {
        const state = await this.coreHandle.runtime.state(savedRunId);
        if (state.status.status === "running") resumeRunId = savedRunId;
      } catch (cause) {
        const code =
          typeof cause === "object" && cause !== null && "code" in cause
            ? cause.code
            : undefined;
        if (
          code !== "no-such-run" &&
          code !== "run-not-found" &&
          code !== "run-deleted" &&
          code !== "director-not-found"
        ) {
          throw cause;
        }
      }
    }
    this.coordinator = createBuilderAgent({
      id: "coordinator",
      ...(resumeRunId ? { runId: resumeRunId } : {}),
      ...(this.actingUserId !== undefined
        ? { principal: this.actingUserId }
        : {}),
      labels: {
        tenantId: this.options.tenantId,
        workspaceId: this.options.tenantId,
        projectId: this.project.id,
      },
      systemPrompt,
      target,
      signal: coordinatorSignal,
      model: this.options.model,
      runtime: this.coreHandle.runtime,
      rules,
      hooks,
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
    reach: Pick<
      TargetOptions,
      "writable" | "readable" | "allowLocalPorts"
    > = {},
  ): Promise<{ target: Target; close: () => Promise<void> }> {
    const mode = env.BUILDER_ISOLATION ?? "seatbelt";
    const create = resolveTargetFactory(mode);
    const paths = {
      workspace,
      home: join(root, "home"),
      bin: join(root, "bin"),
      state: join(root, "state"),
      socket: targetSocketPath(
        join(tmpdir(), "bsock"),
        `${String(Bun.hash(root)).slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`,
      ),
    };
    if (usesHttpBridge(mode)) {
      return openContainerSandbox(
        create,
        tools,
        {
          paths,
          commands: ["builder"],
          denyRead: projectDenyRead(
            this.options.dataDirectory,
            this.project.root,
          ),
          cacheDir: this.cacheDir,
          ...reach,
        },
        mode === "docker",
      );
    }
    const token = crypto.randomUUID();
    let target: Target | undefined;
    // Start the Unix socket listener before creating the target so container/VM targets
    // (Apple Container, SmolVM) can mount the existing host socket at startup.
    const host = await serveTarget(
      paths.socket,
      token,
      () => tools,
      (text) => target?.modelText(text) ?? text,
    );
    try {
      target = await create({
        paths,
        commands: ["builder"],
        token,
        denyRead: projectDenyRead(
          this.options.dataDirectory,
          this.project.root,
        ),
        cacheDir: this.cacheDir,
        ...reach,
      });
    } catch (cause) {
      await host.stop();
      throw cause;
    }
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
      let started = false;
      try {
        const result = await this.take(inputs);
        open = result.open;
        started = result.started;
      } finally {
        this.turn = undefined;
        if (started) this.project.live({ type: "message.run.ended" });
      }
      if (open) this.deliver();
    })();
  }

  /** One coordinator turn on these inputs; open is false when the server closed it or the person stopped it. */
  private async take(
    inputs: readonly Input[],
  ): Promise<{ open: boolean; started: boolean }> {
    const initial = inputs.map((input) => input.seq);
    this.taken = new Set(initial);
    const abort = new AbortController();
    this.turnAbort = abort;
    let outcome: "completed" | "failed" | "aborted" | "closed" = "completed";
    let started = false;
    try {
      await writeInputs(this, this.coordinatorWorkspace, DESIGN_INPUTS, true);
      const map = buildProjectMap({
        data: this.project.data,
        planSteps: this.planSteps(),
        openQuestions: this.project.openQuestions(),
        preview: await this.preview.state(),
      });
      await writeProjectMap(this.coordinatorWorkspace, map.markdown);
      if (this.closed) {
        outcome = "closed";
      } else if (abort.signal.aborted) {
        outcome = "aborted";
      } else {
        const mapPrefix =
          map.hash !== this.lastSentMapHash ? `${map.compact}\n\n` : "";
        this.lastSentMapHash = map.hash;
        this.liveIntentId = undefined;
        this.liveText = "";
        this.liveThinking = "";
        started = true;
        this.project.live({ type: "message.run.started" });
        const sent = await this.coordinator.send(
          `${mapPrefix}${inboxText(inputs)}`,
        );
        if (this.closed) {
          outcome = "closed";
        } else {
          if (this.coordinator.runId !== undefined) {
            await this.recordCoreRunId("coordinator", this.coordinator.runId);
          }
          if (abort.signal.aborted) {
            outcome = "aborted";
          } else if (
            sent.error !== undefined ||
            sent.report.status === "failed"
          ) {
            outcome = "failed";
            this.project.live({ type: "inference.error" });
            if (sent.error === undefined && sent.report.error !== undefined) {
              await this.project.emit({
                type: "error",
                text: sent.report.error.message,
              });
            }
          } else if (sent.report.status === "cancelled") {
            outcome = "failed";
            this.project.live({ type: "inference.error" });
            await this.project.emit({
              type: "error",
              text: "Coordinator run was cancelled unexpectedly.",
            });
          } else {
            this.project.live({ type: "inference.done" });
          }
        }
      }
    } catch (cause) {
      if (this.closed) {
        outcome = "closed";
      } else if (abort.signal.aborted) {
        outcome = "aborted";
      } else if (cause instanceof AgentClosedError) {
        outcome = "closed";
      } else {
        outcome = "failed";
        this.project.live({ type: "inference.error" });
        await this.project.emit({
          type: "error",
          text: cause instanceof Error ? cause.message : String(cause),
        });
      }
    } finally {
      // Single explicit turn-end transition: mark handled BEFORE emitting message.run.ended so any
      // client refetching GET /run-states immediately observes atWork(session) === false.
      const toHandle =
        outcome === "closed"
          ? []
          : outcome === "failed"
            ? initial
            : [...this.taken];
      this.taken.clear();
      for (const seq of toHandle) {
        await this.project.emit({ type: "handled", of: seq });
      }
      this.liveIntentId = undefined;
      this.liveText = "";
      this.liveThinking = "";
      if (this.turnAbort === abort) this.turnAbort = undefined;
    }
    return {
      open: outcome === "completed" || outcome === "failed",
      started,
    };
  }

  /** What reached the inbox since the turn under way began, so the person never waits on a turn. */
  private async arrived(): Promise<string | undefined> {
    const fresh = unhandled(this.project.history()).filter(
      (input) => !this.taken.has(input.seq),
    );
    if (fresh.length === 0) return undefined;
    for (const input of fresh) this.taken.add(input.seq);
    return inboxText(fresh);
  }

  /** Builder reporting to the coordinator; a note that does not wake it waits in the inbox for its next turn. */
  async note(text: string, wakes = true) {
    if (this.closed) return;
    // An agent's reply and an error may name host paths; the coordinator reads them as it sees them.
    await this.project.emit({
      type: "note",
      text: `${BUILDER_NOTE_LEAD}${this.coordinatorTarget.modelText(text)}`,
    });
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
    await this.coordinator.close();
    await this.coreHandle.close();
    if (this.turn) await this.turn.catch(() => {});
    await this.closeCoordinator();
    clearInputsCache(this.coordinatorWorkspace);
  }

  // ---- What the plugin host reads of the project -------------------------------------------

  listed() {
    return listedArtifacts(this.project.data);
  }
  facts() {
    return factsOf(
      this.project.data,
      this.options.access.preferences(this.actingUserId),
    );
  }
  planSteps(cards: Cards = this.cards()) {
    return planFor(this.catalog, this.project.data, cards);
  }
  openScreens() {
    return this.project
      .openQuestions()
      .flatMap(({ asked }) =>
        "plugin" in asked
          ? [{ plugin: asked.plugin, action: asked.action }]
          : [],
      );
  }

  cards(): Cards {
    const answers = new Map<
      string,
      Extract<
        ReturnType<Project["history"]>[number],
        { type: "answer" }
      >["answer"]
    >();
    for (const event of this.project.history()) {
      if (event.type === "answer") answers.set(event.id, event.answer);
    }
    const latestByScreen = new Map<
      string,
      { plugin: string; action: string; settled: boolean }
    >();
    for (const event of this.project.history()) {
      if (event.type !== "question") continue;
      const { id, asked } = event.question;
      if (!("plugin" in asked)) continue;
      const answer = answers.get(id);
      if (answer === undefined) continue;
      let settled = false;
      if ("output" in answer) {
        const screen = this.catalog.screens.find(
          (each) =>
            each.plugin === asked.plugin && each.action === asked.action,
        );
        if (screen) {
          const checked = screen.answer(answer.output, asked.input);
          settled = checked.ok && checked.settles;
        } else {
          settled = true;
        }
      }
      latestByScreen.set(`${asked.plugin}\0${asked.action}`, {
        plugin: asked.plugin,
        action: asked.action,
        settled,
      });
    }
    const screens = [...latestByScreen.values()]
      .filter((entry) => entry.settled)
      .map(({ plugin, action }) => ({ plugin, action }));
    return { open: this.openScreens(), answered: screens };
  }

  setActingUser(userId: string) {
    this._actingUserId = userId;
  }

  isPrivateValue(name: string): boolean {
    return (
      this.catalog.values.get(name)?.private === true ||
      /(?:claimurl|secret|token)/i.test(name)
    );
  }

  values(names: readonly string[], options?: { includePrivate?: boolean }) {
    const includePrivate = options?.includePrivate ?? true;
    return Object.fromEntries(
      names.map((name) => [
        name,
        !includePrivate && this.isPrivateValue(name)
          ? null
          : (this.project.data.values[name] ?? null),
      ]),
    );
  }

  working(): Working[] {
    return this.project.data.runs
      .filter((run) => run.status === "running")
      .map((run) => ({
        runId: run.runId,
        role: run.role,
        state: run.state,
        ...(run.concept ? { concept: run.concept } : {}),
      }));
  }

  /**
   * The person's answer to an open question. A screen's answer saves what it writes and records
   * what it approves before the coordinator hears it, as Builder's answers route does.
   */
  async answer(id: string, given: GivenQuestionAnswer) {
    if (this.closed) throw new Error("session_closed");
    if (this.answering.has(id)) throw new Error("question_not_open");
    const question = this.project
      .openQuestions()
      .find((open) => open.id === id);
    if (!question) throw new Error("question_not_open");
    this.answering.add(id);
    try {
      const { asked } = question;
      let heard = "";
      let shouldResume = true;
      if ("plugin" in asked && "output" in given) {
        const screen = this.catalog.screens.find(
          (each) =>
            each.plugin === asked.plugin && each.action === asked.action,
        );
        if (!screen)
          throw new Error(`${asked.plugin} ${asked.action} is not installed`);
        const answered = screen.answer(given.output, asked.input);
        if (!answered.ok) throw new Error(`refused: ${answered.text}`);
        shouldResume = answered.settles || answered.declines;
        await validateShownArtifacts(this.project, answered.approves);
        if (Object.keys(answered.values).length > 0)
          await this.project.record({
            type: "values.saved",
            values: answered.values,
          });
        for (const shown of answered.approves)
          await approveShownArtifact(this.project, shown);
        const steps = this.project.data.plan?.steps ?? [];
        const declined = steps.find(
          (step) =>
            !step.skipped &&
            "plugin" in step &&
            step.plugin === screen.plugin &&
            step.action === screen.action,
        );
        if (answered.declines && declined) {
          const skipped = {
            by: "person" as const,
            why: "They declined it.",
            at: now(),
          };
          await savePlan(
            this,
            steps.map((step) =>
              step === declined ? { ...step, skipped } : step,
            ),
          );
        }
        heard = `The person answered the ${screen.name} screen: ${json(given.output)}`;
      } else if ("answers" in given)
        heard = `The person answered: ${json(given.answers)}`;
      else if ("reply" in given) {
        if ("plugin" in asked) shouldResume = false;
        heard = `The person replied instead of answering: ${given.reply}`;
      } else heard = `The person answered: ${json(given)}`;
      await this.project.emit({ type: "answer", id, answer: given });
      if (question.resume !== undefined && shouldResume) {
        const resumed = await resumeQuestionAnswer(
          this,
          question.resume,
          given,
        );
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
    if (this.stopping !== undefined) return this.stopping;
    const cutoffSeq = this.project.history().at(-1)?.seq ?? 0;
    const inflight = (async () => {
      try {
        const activeTurn = this.turn;
        // Only cancel the coordinator when a turn is actively running; cancelling an idle Core
        // open-conversation run queues input.cancel in core.db and wipes history on the next turn.
        if (activeTurn !== undefined) {
          this.turnAbort?.abort();
          await this.coordinator
            .cancel({ reason: "stopped_by_user" })
            .catch(() => {});
        }
        const activeRunIds = new Set([
          ...this.live.keys(),
          ...this.project.data.runs
            .filter((run) => run.status === "running")
            .map((run) => run.runId),
        ]);
        await Promise.all(
          [...activeRunIds].map((runId) => this.stopRun(runId)),
        );
        if (activeTurn !== undefined) await activeTurn;
        for (const input of unhandled(this.project.history())) {
          if (input.seq <= cutoffSeq) {
            await this.project.emit({ type: "handled", of: input.seq });
          }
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
    const wasActive =
      run !== undefined &&
      (run.status === "running" || run.status === "paused");
    const live = this.live.get(runId);
    try {
      await this.project.record({
        type: "run.ended",
        runId,
        status: "cancelled",
      });
      if (live) await live.close();
    } finally {
      releaseAppWriter(this, runId);
    }
    if (options?.notify && wasActive) {
      await this.note(
        `The person stopped agent ${runId} (${run.plugin} ${run.action}).`,
        true,
      );
    }
  }

  run(runId: string): RunRecord {
    return need(this.project.data.runs.find((run) => run.runId === runId));
  }

  inApp(run: RunRecord) {
    const installed = this.catalog.packages.get(run.workflow);
    return (
      installed !== undefined &&
      "agent" in installed &&
      installed.agent.workspace?.kind === "app"
    );
  }

  workspaceOf(run: RunRecord) {
    return this.inApp(run)
      ? this.appFolder
      : join(this.project.root, "runs", run.runId, "workspace");
  }

  private coreRunIdOf(key: string): string | undefined {
    const valueKey =
      key === "coordinator" ? "core.coordinatorRunId" : `core.run.${key}`;
    const saved = this.project.data.values[valueKey];
    return typeof saved === "string" && saved !== "" ? saved : undefined;
  }

  async recordCoreRunId(key: string, coreRunId: string): Promise<void> {
    const valueKey =
      key === "coordinator" ? "core.coordinatorRunId" : `core.run.${key}`;
    if (this.project.data.values[valueKey] === coreRunId) return;
    await this.project.record({
      type: "values.saved",
      values: { [valueKey]: coreRunId },
    });
  }

  async usageOf(key: string): Promise<TokenUsage> {
    const zero: TokenUsage = {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      thinking: 0,
    };
    if (key === "coordinator" && this.coordinator?.runId !== undefined) {
      try {
        return (await this.coordinator.usage()).total;
      } catch {
        return zero;
      }
    }
    const live = key !== "coordinator" ? this.live.get(key) : undefined;
    if (live && live.agent.runId !== undefined) {
      try {
        return (await live.agent.usage()).total;
      } catch {
        return zero;
      }
    }
    const savedId = this.coreRunIdOf(key);
    if (savedId === undefined) return zero;
    try {
      return totalUsage(await this.coreRuntime.state(savedId));
    } catch {
      return zero;
    }
  }
}
