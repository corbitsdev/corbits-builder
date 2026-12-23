import { mkdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createModelInference,
  createShellTool,
  defineBuilderDirector,
  type Inference,
  type Model,
  type ModelInferenceOptions,
  type TokenUsage,
} from "@corbits-builder/ai";
import type { WorkOrigin, Working } from "@corbits-builder/plugin";
import {
  BUILDER_NOTE_LEAD,
  deliveredAnswer,
  type GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import { type } from "arktype";
import type { Attachment } from "../core/attachment.ts";
import { mergeOrigins } from "../core/project-module.ts";
import { openCore, totalUsage, type Core } from "../core/runtime.ts";
import { refreshRefused } from "../credentials/chatgpt-oauth.ts";
import { env, ISOLATION_MODE } from "../db/environment.ts";
import { createSerialQueue } from "../db/serial-queue.ts";
import { CATALOG, type Catalog } from "../plugins/catalog.ts";
import { execute, executePause } from "../plugins/execute.ts";
import { serveTarget, serveTargetHttp } from "@corbits-builder/isolation/host";
import { Preview } from "@corbits-builder/isolation/preview-runner";
import { safeMkdirInside } from "@corbits-builder/isolation/safe-files";
import {
  targetSocketPath,
  type Target,
  type TargetFactory,
  type TargetOptions,
} from "@corbits-builder/isolation/target";
import {
  resolveTargetFactory,
  usesHttpBridge,
} from "@corbits-builder/isolation/targets";
import type { HostTool } from "@corbits-builder/isolation/tools";
import { previewCommand } from "./preview.ts";
import {
  adapter,
  coordinatorTools,
  FEEDBACK_APPROVE_LABEL,
  handleSetPlanAnswer,
  savePlan,
} from "../coordinator/commands.ts";
import {
  clearInputsCache,
  DESIGN_INPUTS,
  hydrateAppFolder,
  markWorkingFolders,
  writeInputs,
} from "./inputs.ts";
import {
  cardsFromLog,
  effectiveApprovalGates,
  factsOf,
  listedArtifacts,
  pendingDocumentApproval,
  planFor,
  type Cards,
} from "./plan.ts";
import { heldAndLackingOf } from "./design-form-factors.ts";
import { DOCUMENTS_DIRECTORY } from "@corbits-builder/schemas/app-files";
import type { AppFolderIsolation } from "@corbits-builder/schemas/project";
import {
  appFolderOf,
  appFolderReading,
  projectRoot,
  protectedIn,
} from "./app-folder.ts";
import { loginEnvironment } from "./login-environment.ts";
import { buildProjectMap, titleLine, writeProjectMap } from "./project-map.ts";
import {
  Project,
  unhandled,
  type ProjectData,
  type Question,
  type RunRecord,
} from "./project.ts";
import {
  coordinatorPrompt,
  persona,
  preferenceValues,
  rulesSection,
} from "../coordinator/prompt.ts";
import {
  AGENTS_FOLDER,
  isStopAbort,
  json,
  need,
  newId,
  now,
  type Live,
  type SessionContext,
  type SessionOptions,
} from "./shared.ts";
import { WORDING } from "./wording.ts";

type InferenceFailure = Extract<
  Awaited<ReturnType<Inference["complete"]>>,
  { ok: false }
>;

const appFolderIn = (projectId: string, options: SessionOptions) =>
  options.appFolder?.path() ??
  appFolderOf(options.dataDirectory, { projectId });

const FeedbackResumeCall = type({
  command: "'feedback'",
  kind: "'bug' | 'feedback'",
  title: "string > 0",
  body: "string > 0",
});

const UnknownArray = type("unknown[]");
const PRIVATE_VALUE_PATTERN = /(?:claimurl|secret|token)/i;

// A plugin's declaration decides; the name only guards a value nothing declares, such as a claim
// link an agent saved under a name of its own.
export function isPrivateValue(
  name: string,
  catalog: Catalog = CATALOG,
): boolean {
  const declared = catalog.values.get(name);
  return declared === undefined
    ? PRIVATE_VALUE_PATTERN.test(name)
    : declared.private === true;
}

export function projectValues(
  values: ProjectData["values"],
  names: readonly string[],
  includePrivate: boolean,
  catalog: Catalog = CATALOG,
) {
  return Object.fromEntries(
    names.map((name) => [
      name,
      !includePrivate && isPrivateValue(name, catalog)
        ? null
        : (values[name] ?? null),
    ]),
  );
}

export function isAppWorkflow(
  workflow: string,
  catalog: Catalog = CATALOG,
): boolean {
  const installed = catalog.packages.get(workflow);
  return (
    installed !== undefined &&
    "agent" in installed &&
    installed.agent.workspace?.kind === "app"
  );
}

async function openContainerSandbox(
  create: TargetFactory,
  tools: readonly HostTool[] | (() => readonly HostTool[]),
  options: Omit<TargetOptions, "token" | "hostPort" | "hostToken">,
  containerBridge = true,
): Promise<{ target: Target; close: () => Promise<void> }> {
  let target: Target | undefined;
  const resolveTools = typeof tools === "function" ? tools : () => tools;
  const httpHost = await serveTargetHttp(resolveTools, {
    containerBridge,
    shown: (text) => target?.modelText(text) ?? text,
  });
  try {
    target = await create({
      ...options,
      token: httpHost.token,
      hostPort: httpHost.port,
      hostToken: httpHost.token,
    });
  } catch (cause) {
    await httpHost.close();
    throw cause;
  }
  return {
    target,
    close: async () => {
      await target.close?.();
      await httpHost.close();
      await rm(dirname(options.paths.socket), { recursive: true, force: true });
    },
  };
}

// What the coordinator hears after a server restart: the messages its lost turns were handling, and
// the agents the restart paused.
function restartNote(
  lost: readonly { text: string }[],
  paused: readonly RunRecord[],
) {
  if (lost.length === 0 && paused.length === 0) return undefined;
  const parts = ["The server restarted."];
  if (lost.length > 0)
    parts.push(
      `Your turn on these was lost; builder agents list and .builder/MAP.md give the current state to continue from:\n${lost.map(({ text }) => `> ${text.replace(BUILDER_NOTE_LEAD, "")}`).join("\n")}`,
    );
  if (paused.length > 0)
    parts.push(
      `Paused: ${paused.map((run) => run.runId).join(", ")}. Continue or stop each with builder agents.`,
    );
  return parts.join("\n\n");
}

async function handleFeedbackAnswer(
  project: Project,
  call: Record<string, unknown>,
  given: GivenQuestionAnswer,
): Promise<string> {
  const parsed = FeedbackResumeCall(call);
  if (parsed instanceof type.errors)
    throw new Error(`invalid feedback call: ${parsed.summary}`);
  const { kind, title, body } = parsed;
  const approved =
    "answers" in given &&
    Array.isArray(given.answers["confirm"]) &&
    given.answers["confirm"].includes(FEEDBACK_APPROVE_LABEL);
  if (!approved)
    return `The person did not approve submitting the ${kind} report "${title}". Nothing was submitted.`;
  const stored = UnknownArray(project.data.values["feedback.reports"]);
  const existing = stored instanceof type.errors ? [] : stored;
  const report = { id: newId("fb"), kind, title, body, approvedAt: now() };
  await project.record({
    type: "values.saved",
    values: { "feedback.reports": [...existing, report] },
  });
  return `Recorded the person-approved ${kind} report "${title}" as ${report.id}.`;
}

async function validateShownArtifacts(
  project: Project,
  approves: readonly { artifactId: string; version: number }[],
) {
  for (const shown of approves) {
    const artifact = project.artifact(shown.artifactId);
    if (!artifact) throw new Error(`${shown.artifactId} is not filed`);
    if (!artifact.versions.some((each) => each.version === shown.version)) {
      throw new Error(
        `${shown.artifactId} has no version ${String(shown.version)}`,
      );
    }
    if (artifact.kind === "design_option") {
      const read = await project.content(artifact, shown.version);
      if (!read)
        throw new Error(
          `${shown.artifactId} has no version ${String(shown.version)}`,
        );
    }
  }
}

async function approveShownArtifact(
  project: Project,
  { artifactId, version }: { artifactId: string; version: number },
) {
  const artifact = project.artifact(artifactId);
  if (!artifact) throw new Error(`${artifactId} is not filed`);
  if (artifact.kind !== "design_option")
    return project.approve(artifactId, version, "screen");
  const read = await project.content(artifact, version);
  if (!read) throw new Error(`${artifactId} has no version ${String(version)}`);
  const design = await project.file({
    kind: "design",
    title: artifact.title,
    content: read.content,
    ...(read.version.files ? { files: read.version.files } : {}),
  });
  await project.approve(design.artifactId, design.version, "screen");
}

async function resumeQuestionAnswer(
  session: SessionContext,
  resume: NonNullable<Question["resume"]>,
  given: GivenQuestionAnswer,
  epoch = session.stopEpoch,
): Promise<string> {
  const halted = () =>
    session.isClosed || session.isStopping || session.stopEpoch !== epoch;
  try {
    if (resume.call["command"] === "feedback") {
      return await handleFeedbackAnswer(session.project, resume.call, given);
    }
    if (resume.call["command"] === "set_plan") {
      const result = await handleSetPlanAnswer(session, resume.call, given);
      return result.content;
    }
    if (resume.mode !== "rerun") return "";
    const pause = await executePause(
      session.catalog,
      adapter(session, undefined, undefined, epoch),
      resume.call,
    );
    if (halted())
      throw new Error(session.isClosed ? "session_closed" : "session_stopping");
    if (typeof pause === "string")
      return `With that answer, your execute call was refused: ${pause}`;
    if (pause !== undefined) {
      await session.project.ask({
        asked: {
          plugin: pause.plugin,
          action: pause.action,
          input: pause.input,
        },
        resume: { mode: pause.resume, call: resume.call },
      });
      return `With that answer, opened ${pause.plugin} ${pause.action} for the person. Wait for their answer.`;
    }
    const ran = await execute(
      session.catalog,
      adapter(session, undefined, undefined, epoch),
      resume.call,
    );
    if (halted())
      throw new Error(session.isClosed ? "session_closed" : "session_stopping");
    return `With that answer, your execute call ran: ${ran.content}`;
  } catch (cause) {
    if (isStopAbort(cause)) throw cause;
    const error = cause instanceof Error ? cause.message : String(cause);
    return `Resuming the previous call failed: ${error}`;
  }
}

function projectDenyRead(
  dataDirectory: string,
  projectRoot: string,
): readonly string[] {
  return [...new Set([homedir(), dataDirectory, dirname(projectRoot)])];
}

function modelKeyOf(model: Model): string {
  return typeof model.key === "function" ? model.key() : model.key;
}

function isAbortError(cause: unknown): boolean {
  return cause instanceof Error && cause.name === "AbortError";
}

function errorMessage(cause: unknown, fallback: string): string {
  if (cause instanceof Error && cause.message.trim() !== "") {
    return cause.message;
  }
  if (typeof cause === "string" && cause.trim() !== "") {
    return cause;
  }
  return fallback;
}

function inferenceFailure(
  code: InferenceFailure["error"]["code"],
  message: string,
): InferenceFailure {
  return {
    ok: false,
    error: {
      code,
      message,
      retryable: false,
    },
  };
}

function abortedFailure(): InferenceFailure {
  return inferenceFailure("aborted", "Stopped by user.");
}

function applyLiveModel(
  input: Parameters<Inference["complete"]>[0],
  liveModel: Model,
): Parameters<Inference["complete"]>[0] {
  const nextOptions = { ...input.options };
  if (liveModel.maxTokens !== undefined) {
    nextOptions.maxTokens = liveModel.maxTokens;
  } else {
    delete nextOptions.maxTokens;
  }
  if (liveModel.effort !== undefined) {
    nextOptions.effort = liveModel.effort;
  } else {
    delete nextOptions.effort;
  }
  const nextInput: Parameters<Inference["complete"]>[0] = {
    ...input,
    source: { ...input.source, model: liveModel.model },
  };
  if (Object.keys(nextOptions).length > 0) {
    nextInput.options = nextOptions;
  } else {
    delete nextInput.options;
  }
  return nextInput;
}

/**
 * One open project: Builder's coordinator as an agent on the host whose tools are commands in its
 * sandbox, and the agents its execute calls start, each in a sandbox of its own. The coordinator's
 * commands, the agents and the files it saves live in ./session, each reading the project here.
 */
export class Session implements SessionContext {
  readonly live = new Map<string, Live>();
  readonly handingOut = createSerialQueue();
  // Aborted when the person stops the coordinator's active turn.
  private turnAbort: AbortController | undefined;
  // Shared in-flight stop promise so concurrent stop() calls serialize cleanly.
  private stopping: Promise<void> | undefined;
  // Monotonic counter incremented on every stop() so in-flight launches detect a stop even after stop() finishes.
  private _stopEpoch = 0;
  // Once closed, the session refuses further turns, notes, and messages.
  private closed = false;
  private closePromise: Promise<void> | undefined;
  get isClosed(): boolean {
    return this.closed;
  }
  get isStopping(): boolean {
    return this.stopping !== undefined;
  }
  get stopEpoch(): number {
    return this._stopEpoch;
  }
  async waitStopped(): Promise<void> {
    if (this.stopping) await this.stopping;
  }
  // Single-writer lock for app/: at most one inApp agent may mutate app/ per session. Only what the
  // writer runs can be outside the sandbox, so its abort is what ends that.
  private appWriter: { runId: string; abort: AbortController } | undefined;
  // Question IDs currently being answered, preventing concurrent double-answer or double-rerun.
  private answering = new Set<string>();
  private lastSentMapHash = "";
  private _actingUserId: string | undefined;
  get actingUserId(): string | undefined {
    return this._actingUserId;
  }
  private currentModel: Model;
  get model(): Model {
    return this.currentModel;
  }
  private liveIntentId: string | undefined;
  private liveText = "";
  private liveThinking = "";
  private readonly closeAbort = new AbortController();
  private readonly shellCommands = new Map<string, string>();
  private stopWatching: (() => void) | undefined;
  private readonly _core: Core;
  private readonly ownsCore: boolean;
  get core(): Core {
    return this._core;
  }
  coordinatorTarget!: Target;
  private closeCoordinator: (() => Promise<void>) | undefined;
  readonly catalog: Catalog = CATALOG;
  readonly cacheDir: string;
  readonly coordinatorWorkspace: string;
  preview: Preview;
  readonly previewTool: HostTool;

  private constructor(
    readonly project: Project,
    readonly options: SessionOptions,
    core: Core,
    ownsCore: boolean,
    appFolder: string,
  ) {
    this._core = core;
    this.ownsCore = ownsCore;
    this._actingUserId = options.userId;
    this.currentModel = options.model;
    this.cacheDir = join(project.root, ".cache");
    this.coordinatorWorkspace = join(project.root, "coordinator", "workspace");
    this.preview = this.previewIn(appFolder);
    this.previewTool = previewCommand(this);
  }

  private previewIn(appFolder: string): Preview {
    const { options, project } = this;
    return new Preview({
      folder: appFolder,
      root: project.root,
      values: () => project.data.values,
      denyRead: projectDenyRead(options.dataDirectory, project.root),
      ...(options.appFolder ? { readable: () => protectedIn(appFolder) } : {}),
      ...appFolderReading(options),
      cacheDir: this.cacheDir,
      // Bind previews to HOST only when LIVE_APP_PORTS is set (Docker published loopback range),
      // so non-Docker HOST=0.0.0.0 servers never expose unfinished apps on the network.
      ...(env.LIVE_APP_PORTS !== undefined
        ? {
            ports: env.LIVE_APP_PORTS,
            ...(env.HOST !== undefined ? { hostname: env.HOST } : {}),
          }
        : {}),
    });
  }

  private coordinatorReadable(): readonly string[] {
    return [join(this.project.root, "runs"), this.appFolder];
  }

  /** Points what was opened on the project's folder at the name it has now. */
  async followAppFolder(): Promise<void> {
    const readable = this.coordinatorReadable();
    await this.coordinatorTarget.setReadable?.(
      this.readableIn(this.coordinatorWorkspace, { readable }) ?? readable,
    );
    await this.coordinatorTarget.link("app", this.appFolder);
    await this.preview.close();
    this.preview = this.previewIn(this.appFolder);
  }

  /**
   * The project's code: the one folder every agent with an app workspace works in. Throws
   * `app_folder_unavailable` when the person's folder the project works in is gone.
   */
  get appFolder(): string {
    return appFolderIn(this.project.id, this.options);
  }

  /** Whether the project works in a folder of the person's rather than one Builder owns. */
  get worksInPlace(): boolean {
    return this.options.appFolder !== undefined;
  }

  /** Whether nothing works in the project now: no coordinator turn and no running agent. */
  idle(): boolean {
    return !this.project.working() && this.working().length === 0;
  }

  static async open(id: string, options: SessionOptions): Promise<Session> {
    // A folder that is gone opens nothing, so the project is read from what it saved.
    const appFolder = appFolderIn(id, options);
    let core: Core;
    let ownsCore = false;
    if (options.core) {
      core = options.core;
    } else {
      const coreDbOptions =
        options.coreDbPath !== undefined
          ? { dbPath: options.coreDbPath }
          : env.BUILDER_DB_PATH === ":memory:"
            ? { dbPath: ":memory:" }
            : { dataDirectory: options.dataDirectory };
      core = openCore({
        ...coreDbOptions,
        tenantId: options.tenantId,
        ...(options.coreAccess ? { access: options.coreAccess } : {}),
      });
      ownsCore = true;
    }
    let session: Session | undefined;
    try {
      const project = await Project.open(
        id,
        projectRoot(options.dataDirectory, id),
        core,
        {
          tenantId: options.tenantId,
          workspaceId: options.tenantId,
          principal: options.userId,
        },
      );
      session = new Session(project, options, core, ownsCore, appFolder);
      // Initialize coordinator before marking recovery state so a failed startup leaves the log untouched.
      await session.startCoordinator();
      // The turns the server stopped in are lost; what they were handling comes back in one note.
      const lost = unhandled(project.history());
      const wakingLost = lost.filter(
        (input) => input.type === "message" || input.wakes !== false,
      );
      const interrupted = project.data.runs.filter(
        ({ status }) => status === "running",
      );
      const lostOrigins = mergeOrigins(
        ...wakingLost.map((input) =>
          input.type === "note" ? input.origins : undefined,
        ),
        ...interrupted.flatMap((run) => [
          run.origins,
          [{ plugin: run.plugin, action: run.action }],
        ]),
      );
      if (wakingLost.length > 0) {
        await core.stopTurn(project.coreRunId, "server_restarted");
        await project.sync(false);
      }
      for (const run of interrupted)
        await project.record({
          type: "run.paused",
          runId: run.runId,
          reason: "The server restarted.",
        });
      const note = restartNote(wakingLost, interrupted);
      if (note)
        await session.note(
          note,
          true,
          lostOrigins.length > 0 ? lostOrigins : undefined,
        );
      return session;
    } catch (cause) {
      if (session) await session.close().catch(() => {});
      else if (ownsCore) await core.close().catch(() => {});
      throw cause;
    }
  }

  /**
   * The coordinator works in its own folder, where it inspects the project's app at ./app
   * read-only and reads each agent's folder at ./agents/<id>, routing code edits through coding
   * actions.
   */
  private async startCoordinator() {
    const root = join(this.project.root, "coordinator");
    const runs = join(this.project.root, "runs");
    await mkdir(this.appFolder, { recursive: true });
    // A refused mark leaves that working folder as it is, so the project still opens.
    if (this.worksInPlace) await markWorkingFolders(this.appFolder, "skip");
    // The restore leaves out every name the volume has for this folder, which has to exist for that.
    if (this.options.restoreApp === true)
      await safeMkdirInside(this.appFolder, DOCUMENTS_DIRECTORY);
    await hydrateAppFolder(
      this.project,
      this.appFolder,
      !this.worksInPlace || this.options.restoreApp === true,
    );
    await mkdir(runs, { recursive: true });
    const { target, close } = await this.sandbox(
      root,
      () => coordinatorTools(this),
      this.coordinatorWorkspace,
      { readable: this.coordinatorReadable() },
    );
    this.coordinatorTarget = target;
    this.closeCoordinator = close;
    await target.link("app", this.appFolder);
    for (const run of this.project.data.runs)
      await this.linkAgent(run.runId, this.workspaceOf(run));
    const systemPrompt = () => {
      const currentPrefs = this.options.access.preferences(this.actingUserId);
      return coordinatorPrompt(
        coordinatorTools(this),
        persona()
          .fromValues(preferenceValues(currentPrefs))
          .fromValues(this.project.data.values)
          .fromRules(this.project.data.rules)
          .settings(),
        currentPrefs.questions,
        effectiveApprovalGates(this.project.data, currentPrefs),
      );
    };
    const rules = () => {
      const currentPrefs = this.options.access.preferences(this.actingUserId);
      return rulesSection(this.project.data.rules, {
        ...preferenceValues(currentPrefs),
        ...this.project.data.values,
      });
    };
    const coordinatorSignal = () => this.turnAbort?.signal;
    const hooks = {
      shell: (id: string, command: string) => {
        this.shellCommands.set(id, command);
        return this.project.recordShell(id, command);
      },
      shellDone: (id: string, output: string, code: number) => {
        const command = this.shellCommands.get(id) ?? "";
        this.shellCommands.delete(id);
        return this.project.recordShellDone(id, command, output, code);
      },
    };
    const shellTool = createShellTool({
      target,
      hooks,
      signal: coordinatorSignal,
    });
    const coordinatorDirector = defineBuilderDirector({
      id: "coordinator",
      systemPrompt,
      model: () => this.currentModel,
      tools: [shellTool],
      rules,
    });
    const activeIntentSignals = new Map<string, AbortSignal>();
    const refusedByModel = new Map<string, Set<string>>();
    const inferenceOptions: ModelInferenceOptions = {
      refusedByModel,
      onDelta: (delta, context) => {
        const callSignal = activeIntentSignals.get(context.intentId);
        if (
          context.runId !== this.project.coreRunId ||
          this.closeAbort.signal.aborted ||
          !callSignal ||
          callSignal.aborted
        )
          return;
        if (context.intentId !== this.liveIntentId) {
          this.liveIntentId = context.intentId;
          this.liveText = "";
          this.liveThinking = "";
        }
        if (delta.type === "text" && delta.text !== "") {
          this.liveText += delta.text;
        } else if (delta.type === "thinking" && delta.thinking !== "") {
          this.liveThinking += delta.thinking;
        } else {
          return;
        }
        this.project.live({
          type: "message.delta",
          delta: {
            ...(this.liveText !== "" ? { text: this.liveText } : {}),
            ...(this.liveThinking !== ""
              ? { thinking: this.liveThinking }
              : {}),
          },
        });
      },
    };
    const { savedModel } = this.options;
    const baseInference =
      savedModel === undefined
        ? createModelInference(this.currentModel, inferenceOptions)
        : {
            complete: async (
              input: Parameters<Inference["complete"]>[0],
              context: Parameters<Inference["complete"]>[1],
              combined: AbortSignal,
            ) => {
              let liveModel: Model | undefined;
              let resolvedKey = "";
              try {
                liveModel = await savedModel();
                if (combined.aborted) return abortedFailure();
                if (liveModel !== undefined) {
                  resolvedKey = modelKeyOf(liveModel);
                }
              } catch (cause) {
                if (combined.aborted || isAbortError(cause)) {
                  return abortedFailure();
                }
                const detail = errorMessage(cause, "");
                return detail === ""
                  ? inferenceFailure("not-found", WORDING.noModel)
                  : inferenceFailure(
                      refreshRefused(cause) ? "unauthorized" : "provider-error",
                      detail,
                    );
              }
              if (liveModel === undefined || resolvedKey.trim() === "") {
                return inferenceFailure("not-found", WORDING.noModel);
              }
              this.currentModel = liveModel;
              return createModelInference(liveModel, inferenceOptions).complete(
                applyLiveModel(input, liveModel),
                context,
                combined,
              );
            },
          };
    const inference: Inference = {
      complete: async (input, context, signal) => {
        const turnSignal =
          context.runId === this.project.coreRunId
            ? this.turnAbort?.signal
            : undefined;
        if (
          signal.aborted ||
          this.closeAbort.signal.aborted ||
          turnSignal?.aborted
        ) {
          return abortedFailure();
        }
        const signals = [signal, this.closeAbort.signal];
        if (turnSignal) signals.push(turnSignal);
        const combined = AbortSignal.any(signals);
        activeIntentSignals.set(context.intentId, combined);
        try {
          return await baseInference.complete(input, context, combined);
        } catch (cause) {
          if (combined.aborted || isAbortError(cause)) {
            return abortedFailure();
          }
          throw cause;
        } finally {
          activeIntentSignals.delete(context.intentId);
        }
      },
    };
    this._core.registerProject(this.project.id, {
      coordinatorDirector,
      shellTool,
      inference,
    });
    this.stopWatching = this.project.startWatching((watchEvent) => {
      if (watchEvent.kind === "settling") {
        this.liveIntentId = undefined;
        this.liveText = "";
        this.liveThinking = "";
      }
    });
  }

  linkAgent(runId: string, workspace: string) {
    return this.coordinatorTarget.link(join(AGENTS_FOLDER, runId), workspace);
  }

  async refreshModel(): Promise<Model> {
    if (this.options.savedModel === undefined) return this.currentModel;
    try {
      const liveModel = await this.options.savedModel();
      if (liveModel !== undefined && modelKeyOf(liveModel).trim() !== "") {
        this.currentModel = liveModel;
      }
    } catch (cause) {
      // Credential lookup failures surface when inference runs; keep the error visible in server logs.
      process.stderr.write(
        `Model refresh failed for ${this.project.id}: ${errorMessage(cause, "unknown error")}\n`,
      );
    }
    return this.currentModel;
  }

  /**
   * A workspace, home and tool socket for one agent, sandboxed so it reaches only its own folder.
   * While the person has the project's sandbox off, the target working in their folder runs as the
   * person instead (`isolationOf`).
   */
  async sandbox(
    root: string,
    tools: readonly HostTool[] | (() => readonly HostTool[]),
    workspace = join(root, "workspace"),
    reach: Pick<
      TargetOptions,
      "writable" | "readable" | "allowLocalPorts" | "network"
    > = {},
  ): Promise<{ target: Target; close: () => Promise<void> }> {
    const resolveTools = typeof tools === "function" ? tools : () => tools;
    const create = resolveTargetFactory(ISOLATION_MODE);
    const readable = this.readableIn(workspace, reach);
    const isolation = this.isolationOf(workspace, reach);
    // Every sandboxed target and the preview can write the project's package cache, and an install
    // runs what it finds there, so a command run as the person uses the person's own caches.
    const runs =
      isolation === "none"
        ? {
            isolation,
            loginEnvironment: await loginEnvironment(),
          }
        : { cacheDir: this.cacheDir };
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
    if (usesHttpBridge(ISOLATION_MODE)) {
      return openContainerSandbox(
        create,
        resolveTools,
        {
          paths,
          commands: ["builder"],
          denyRead: projectDenyRead(
            this.options.dataDirectory,
            this.project.root,
          ),
          ...runs,
          ...reach,
          ...(readable ? { readable } : {}),
        },
        ISOLATION_MODE === "docker",
      );
    }
    const token = crypto.randomUUID();
    let target: Target | undefined;
    // Start the Unix socket listener before creating the target so container/VM targets
    // (Apple Container, SmolVM) can mount the existing host socket at startup.
    const host = await serveTarget(
      paths.socket,
      token,
      resolveTools,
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
        ...runs,
        ...reach,
        ...(readable ? { readable } : {}),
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
   * How a target's commands run, by the project's mode as the target is made. Only the target
   * working in the person's folder ever runs without the sandbox; an offline one keeps it, since
   * nothing else could hold it offline.
   */
  isolationOf(
    workspace: string,
    reach: Pick<TargetOptions, "network">,
  ): AppFolderIsolation {
    return this.options.appFolder?.isolation() === "none" &&
      workspace === this.appFolder &&
      reach.network !== "none"
      ? "none"
      : "sandbox";
  }

  /**
   * What a sandbox may read but not change. One that reaches the person's folder also gets the
   * folder's protected paths, whether or not they exist, so no sandboxed command commits, rewrites
   * history, makes a repository there or changes the documents Builder keeps in it.
   */
  private readableIn(
    workspace: string,
    reach: Pick<TargetOptions, "readable" | "writable">,
  ): readonly string[] | undefined {
    if (!this.worksInPlace) return reach.readable;
    const appFolder = this.appFolder;
    const reached = [
      workspace,
      ...(reach.readable ?? []),
      ...(reach.writable ?? []),
    ].includes(appFolder);
    return reached
      ? [...(reach.readable ?? []), ...protectedIn(appFolder)]
      : reach.readable;
  }

  private ensureTurnAbort(): void {
    if (this.turnAbort === undefined || this.turnAbort.signal.aborted) {
      this.turnAbort = new AbortController();
    }
  }

  private async prepareCoordinatorTurn(): Promise<{
    mapPrefix: string;
    hash: string;
  }> {
    await this.refreshModel();
    await writeInputs(this, this.coordinatorWorkspace, DESIGN_INPUTS, true);
    const planSteps = this.planSteps();
    const pending = pendingDocumentApproval(
      this.project.data,
      planSteps,
      this.facts().approvalGates,
    );
    const name = this.options.projectName();
    const map = buildProjectMap({
      data: this.project.data,
      name,
      planSteps,
      ...(pending ? { pendingArtifactId: pending.artifactId } : {}),
      openQuestions: this.project.openQuestions(),
      preview: await this.preview.state(),
      formFactors: await heldAndLackingOf(this),
    });
    await writeProjectMap(this.coordinatorWorkspace, map.markdown);
    if (map.hash !== this.lastSentMapHash)
      return { mapPrefix: `${map.compact}\n\n`, hash: map.hash };
    const mapPrefix = name.state === "unnamed" ? `${titleLine(name)}\n\n` : "";
    return { mapPrefix, hash: map.hash };
  }

  /** Holds one in-memory handoff origin until the waking note commits, errors, or Stop invalidates it. */
  async withHandoff<T>(
    origins: readonly WorkOrigin[] | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (origins === undefined || origins.length === 0) return fn();
    const epoch = this._stopEpoch;
    const token = this.project.beginHandoff(origins);
    try {
      return await fn();
    } finally {
      if (epoch === this._stopEpoch) this.project.endHandoff(token);
    }
  }

  /** Builder reporting to the coordinator; a note that does not wake it waits in Core for its next turn. */
  async note(
    text: string,
    wakes = true,
    origins?: readonly WorkOrigin[],
    expectedEpoch?: number,
    attachments?: readonly Attachment[],
  ) {
    const staleEpoch = () =>
      expectedEpoch !== undefined && this._stopEpoch !== expectedEpoch;
    if (this.closed || staleEpoch()) return;
    let prepared: { mapPrefix: string; hash: string } | undefined;
    if (wakes) {
      if (this.stopping) await this.stopping;
      if (this.closed || staleEpoch()) return;
      this.ensureTurnAbort();
      prepared = await this.prepareCoordinatorTurn();
      if (this.closed || staleEpoch()) return;
      if (this.stopping) await this.stopping;
      if (this.closed || staleEpoch()) return;
      this.ensureTurnAbort();
    }
    if (this.closed || staleEpoch()) return;
    // An agent's reply and an error may name host paths; the coordinator reads them as it sees them.
    await this.project.note(
      `${BUILDER_NOTE_LEAD}${this.coordinatorTarget.modelText(text)}`,
      wakes,
      prepared?.mapPrefix,
      wakes ? attachments : undefined,
      wakes ? origins : undefined,
    );
    if (prepared !== undefined) this.lastSentMapHash = prepared.hash;
  }

  async tell(
    text: string,
    attachments?: readonly Attachment[],
  ): Promise<{ seq: number; at: string } | undefined> {
    if (this.closed) return undefined;
    if (this.stopping) await this.stopping;
    if (this.closed) return undefined;
    this.ensureTurnAbort();
    const prepared = await this.prepareCoordinatorTurn();
    if (this.closed) return undefined;
    if (this.stopping) await this.stopping;
    if (this.closed) return undefined;
    this.ensureTurnAbort();
    const sent = await this.project.message(
      text,
      prepared.mapPrefix,
      attachments,
    );
    this.lastSentMapHash = prepared.hash;
    return sent;
  }

  close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closed = true;
    this.closePromise = (async () => {
      this.closeAbort.abort();
      this.turnAbort?.abort();
      // A starter's setup belongs to no run yet, so closing the runs below would leave it going.
      this.appWriter?.abort.abort();
      const liveEntries = [...this.live.entries()];
      await Promise.all(liveEntries.map(([, run]) => run.close()));
      this.appWriter = undefined;
      await this.preview.close();
      this.stopWatching?.();
      this.stopWatching = undefined;
      await this._core.waitIdle(this.project.coreRunId).catch(() => {});
      this._core.unregisterProject(this.project.id);
      if (this.ownsCore) await this._core.close();
      await this.closeCoordinator?.();
      clearInputsCache(this.coordinatorWorkspace);
    })();
    return this.closePromise;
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
    return {
      open: this.openScreens(),
      answered: cardsFromLog(this.catalog, this.project.history(), false)
        .answered,
    };
  }

  setActingUser(userId: string) {
    this._actingUserId = userId;
  }

  isPrivateValue(name: string): boolean {
    return isPrivateValue(name, this.catalog);
  }

  values(names: readonly string[], options?: { includePrivate?: boolean }) {
    return projectValues(
      this.project.data.values,
      names,
      options?.includePrivate ?? true,
      this.catalog,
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
  async answer(id: string, given: GivenQuestionAnswer): Promise<boolean> {
    if (this.closed) throw new Error("session_closed");
    if (this.answering.has(id)) throw new Error("question_not_open");
    const question = this.project
      .openQuestions()
      .find((open) => open.id === id);
    if (!question) throw new Error("question_not_open");
    const delivered = deliveredAnswer(given);
    const { attachments: attachmentIds = [] } = delivered;
    const materials = attachmentIds.map((artifactId) => {
      const material = this.project.material(artifactId);
      if (!material)
        throw new Error(`refused: ${artifactId} is not an attached file`);
      return material;
    });
    this.answering.add(id);
    try {
      const epoch = this._stopEpoch;
      const halted = () =>
        this.closed || this.isStopping || this._stopEpoch !== epoch;
      if (this.stopping) await this.stopping;
      if (this.closed) throw new Error("session_closed");
      if (halted()) return false;
      const { asked } = question;
      let heard = "";
      let shouldResume = true;
      let screenAction:
        | {
            values: Record<string, unknown>;
            approves: readonly { artifactId: string; version: number }[];
            declines: boolean;
            plugin: string;
            action: string;
          }
        | undefined;
      let answerOrigins: readonly WorkOrigin[] | undefined;
      if ("plugin" in asked && "output" in delivered) {
        const screen = this.catalog.surfaces.find(
          (each) =>
            each.plugin === asked.plugin && each.action === asked.action,
        );
        if (!screen)
          throw new Error(`${asked.plugin} ${asked.action} is not installed`);
        const answered = screen.answer(delivered.output);
        if (!answered.ok) throw new Error(`refused: ${answered.text}`);
        shouldResume = answered.settles || answered.declines;
        await validateShownArtifacts(this.project, answered.approves);
        if (this.closed) throw new Error("session_closed");
        if (halted()) return false;
        screenAction = {
          values: answered.values,
          approves: answered.approves,
          declines: answered.declines,
          plugin: screen.plugin,
          action: screen.action,
        };
        if (!answered.declines) {
          answerOrigins = mergeOrigins(question.origins, [
            { plugin: asked.plugin, action: asked.action },
          ]);
        }
        heard = `The person answered the ${screen.name} screen: ${json(delivered.output)}`;
        // Builder opens a waited step's screen itself, so the coordinator may never have
        // discovered its plugin; an answer that leaves the step open carries what to do next.
        if (!shouldResume && question.resume?.mode === "rerun")
          heard += `\n\n${[
            screen.description,
            this.catalog.pluginSettings.get(screen.plugin)?.guidance,
          ]
            .filter((part): part is string => Boolean(part))
            .join("\n\n")}`;
      } else if ("answers" in delivered) {
        if (question.origins !== undefined && question.origins.length > 0) {
          answerOrigins = mergeOrigins(question.origins);
        }
        heard = `The person answered: ${json(delivered.answers)}`;
      } else if ("reply" in delivered) {
        if ("plugin" in asked) {
          shouldResume = false;
          heard = `The person replied in chat instead of answering the ${asked.plugin} ${asked.action} screen (which closed it): ${delivered.reply}`;
        } else {
          heard = `The person replied in chat instead of answering the question (which closed it; ask again with builder question if you still need an answer): ${delivered.reply}`;
        }
      } else {
        heard = `The person answered: ${json(delivered)}`;
      }
      if (materials.length > 0)
        heard += `\n\n${WORDING.materialNote(materials.map(({ title }) => `inputs/${title}`))}`;
      const attachments = this.project.attachments(attachmentIds);
      await this.withHandoff(answerOrigins, async () => {
        if (screenAction !== undefined) {
          if (Object.keys(screenAction.values).length > 0)
            await this.project.record({
              type: "values.saved",
              values: screenAction.values,
            });
          for (const shown of screenAction.approves)
            await approveShownArtifact(this.project, shown);
          const steps = this.project.data.plan?.steps ?? [];
          const declined = steps.find(
            (step) =>
              !step.skipped &&
              "plugin" in step &&
              step.plugin === screenAction.plugin &&
              step.action === screenAction.action,
          );
          if (screenAction.declines && declined) {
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
        }
        await this.project.answer(id, delivered);
        if (halted()) return;
        if (question.resume !== undefined && shouldResume) {
          try {
            const resumed = await resumeQuestionAnswer(
              this,
              question.resume,
              delivered,
              epoch,
            );
            if (resumed) heard += `\n\n${resumed}`;
          } catch (cause) {
            if (isStopAbort(cause)) return;
            throw cause;
          }
        }
        if (halted()) return;
        await this.note(heard, true, answerOrigins, epoch, attachments);
      });
      return true;
    } finally {
      this.answering.delete(id);
    }
  }

  // ---- The project's agents ----------------------------------------------------------------

  /** Stops the active coordinator turn and any running child agents without terminating the project run. */
  stop(): Promise<void> {
    if (this.stopping !== undefined) return this.stopping;
    this._stopEpoch += 1;
    this.project.clearHandoffs();
    const inflight = (async () => {
      try {
        this.turnAbort?.abort();
        await this._core.stopTurn(this.project.coreRunId, "stopped_by_user");
        const activeRunIds = new Set([
          ...this.live.keys(),
          ...this.project.data.runs
            .filter(
              (run) => run.status === "running" || run.status === "paused",
            )
            .map((run) => run.runId),
        ]);
        await Promise.all(
          [...activeRunIds].map((runId) => this.stopRun(runId)),
        );
        await this._core.waitIdle(this.project.coreRunId).catch(() => {});
        await this.project.sync(true);
      } finally {
        this.turnAbort = undefined;
        this.stopping = undefined;
      }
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
    const coreRunId = live?.agent.runId ?? this.coreRunIdOf(runId);
    try {
      await this.project.record({
        type: "run.ended",
        runId,
        status: "cancelled",
      });
      if (live) {
        await live.agent.cancel({ reason: "stopped" }).catch(() => {});
      }
      const targetCoreRunId = live?.agent.runId ?? coreRunId;
      if (targetCoreRunId !== undefined) {
        await this._core
          .cancelChild(targetCoreRunId, "stopped")
          .catch(() => {});
      }
      if (live) {
        await live.close();
      }
    } finally {
      this.releaseAppWriter(runId);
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
    return isAppWorkflow(run.workflow, this.catalog);
  }

  activeAppWriter(): string | undefined {
    return (
      this.appWriter?.runId ??
      this.project.data.runs.find(
        (run) => run.status === "running" && this.inApp(run),
      )?.runId
    );
  }

  acquireAppWriter(runId: string, label: string): string | undefined {
    const active = this.activeAppWriter();
    if (active !== undefined && active !== runId) {
      return `Cannot ${label}: agent ${active} is already editing app/. Wait for ${active} to report back, or stop it first with builder agents stop ${active}.`;
    }
    this.appWriter = { runId, abort: new AbortController() };
    return undefined;
  }

  /**
   * The signal that ends what the app writer runs next: its starter's setup, or its run. Each step
   * takes a new one before its target is made, because a step begun after the person switched the
   * sandbox on is sandboxed and need not stop. A run that no longer holds the folder gets a signal
   * already aborted.
   */
  renewAppWriterSignal(runId: string): AbortSignal {
    if (this.appWriter?.runId !== runId) return AbortSignal.abort();
    this.appWriter.abort = new AbortController();
    return this.appWriter.abort.signal;
  }

  /**
   * Stops what the app writer runs now, as a person's stop of that agent does. A writer still
   * setting up has no run to stop: its setup ends and its agent then starts sandboxed.
   */
  async stopAppWriter(): Promise<void> {
    if (this.appWriter === undefined) return;
    const { runId, abort } = this.appWriter;
    abort.abort();
    if (this.working().some((run) => run.runId === runId))
      await this.stopRun(runId, { notify: true });
  }

  releaseAppWriter(runId: string): void {
    if (this.appWriter?.runId === runId) this.appWriter = undefined;
  }

  workspaceOf(run: RunRecord) {
    return this.inApp(run)
      ? this.appFolder
      : join(this.project.root, "runs", run.runId, "workspace");
  }

  coreRunIdOf(key: string): string | undefined {
    if (key === "coordinator") return this.project.coreRunId;
    const saved = this.project.data.values[`core.run.${key}`];
    return typeof saved === "string" && saved !== "" ? saved : undefined;
  }

  async recordCoreRunId(key: string, coreRunId: string): Promise<void> {
    if (key === "coordinator") return;
    const valueKey = `core.run.${key}`;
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
    const runId =
      key === "coordinator"
        ? this.project.coreRunId
        : (this.live.get(key)?.agent.runId ?? this.coreRunIdOf(key));
    if (runId === undefined) return zero;
    try {
      return totalUsage(await this._core.runtime.state(runId));
    } catch {
      return zero;
    }
  }
}
