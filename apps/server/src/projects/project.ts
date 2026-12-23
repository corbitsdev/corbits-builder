import { parse } from "node:path";
import { MIMEType } from "node:util";
import type { WorkOrigin } from "@corbits-builder/plugin";
import {
  APP_KIND,
  isDocumentKind,
  MATERIAL_KIND,
} from "@corbits-builder/schemas/artifact";
import {
  AskedQuestion,
  type QuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import type { AppFiles } from "@corbits-builder/schemas/app-files";
import { type } from "arktype";
import {
  builderModule,
  emptyBuilderModuleState,
  type Core,
  type EnsureProjectRunOptions,
  type ProjectCoreWatchEvent,
} from "../core/runtime.ts";
import {
  BytesAbsent,
  bytes,
  readAll,
  type Attachment,
  type BlobDescriptor,
} from "../core/attachment.ts";
import {
  mergeOrigins,
  type BuilderModuleState,
  type ChildMeta,
} from "../core/project-module.ts";
import { createSerialQueue } from "../db/serial-queue.ts";
import { appContent, packApp, unpackApp } from "./app-version.ts";
import {
  ArtifactVersion,
  type Artifact,
  type Change,
  type Heard,
  type Input,
  type LiveEvent,
  type ProjectData,
  type ProjectEvent,
  type Question,
  type RunRecord,
  type Stamped,
  type VersionFiles,
} from "./project-types.ts";

type RunLifecycleChange = Extract<
  Change,
  { type: "run.started" | "run.paused" | "run.continued" | "run.ended" }
>;

export type FiledArtifact = {
  artifactId: string;
  kind: string;
  title: string;
  version: number;
  sha256: string;
};

export type AttachedFile = FiledArtifact;

/** The kind of a file the coordinator saves without naming one. */
export const FILE_KIND = "file";

const PROJECT_GATE_PREFIX = "project__";
// The longest file name macOS and Linux disks take.
const MAX_NAME_BYTES = 255;
// Read from the bytes, since the uploading client or file name can claim anything.
const RASTER_IMAGES: readonly (readonly [string, RegExp])[] = [
  ["image/png", /^\x89PNG\r\n/],
  ["image/jpeg", /^\xff\xd8\xff/],
  ["image/gif", /^GIF8[79]a/],
  ["image/webp", /^RIFF[^]{4}WEBP/],
];
const PDF_MAGIC = /^%PDF-/;
const MODEL_MEDIA_TYPES = new Set([
  ...RASTER_IMAGES.map(([mediaType]) => mediaType),
  "application/pdf",
]);
// Anthropic's limit for one inline image; larger files go by path so providers never reject the turn.
const MAX_INLINE_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export class StaleDocumentVersionError extends Error {
  constructor() {
    super(
      "The document changed before it was approved. Review the latest version.",
    );
  }
}

const sha256 = (content: string | Uint8Array) =>
  new Bun.CryptoHasher("sha256").update(content).digest("hex");
const inputId = (prefix: string) =>
  `${prefix}:${crypto.randomUUID().slice(0, 12)}`;

/** The raster image media type matching the leading bytes, or undefined for anything else. */
export function rasterImageMediaType(raw: Uint8Array): string | undefined {
  const head = Buffer.from(raw.subarray(0, 12)).toString("latin1");
  return RASTER_IMAGES.find(([, magic]) => magic.test(head))?.[0];
}

function materialMediaType(raw: Uint8Array, title: string): string {
  const raster = rasterImageMediaType(raw);
  if (raster !== undefined) return raster;
  const head = Buffer.from(raw.subarray(0, 5)).toString("latin1");
  if (PDF_MAGIC.test(head)) return "application/pdf";
  const claimed = new MIMEType(Bun.file(title).type).essence;
  return MODEL_MEDIA_TYPES.has(claimed) ? "application/octet-stream" : claimed;
}

/** What the coordinator was handed and has not finished with, oldest first. */
export function unhandled(log: readonly Stamped<ProjectEvent>[]): Input[] {
  const handled = new Set(
    log.flatMap((event) => (event.type === "handled" ? [event.of] : [])),
  );
  return log.filter(
    (event): event is Input =>
      (event.type === "note" ||
        (event.type === "message" && event.from === "person")) &&
      !handled.has(event.seq),
  );
}

/** Unhandled inputs that should wake the coordinator (excludes non-waking notes). */
export function wakingUnhandled(
  log: readonly Stamped<ProjectEvent>[],
): Input[] {
  return unhandled(log).filter(
    (event) => event.type === "message" || event.wakes !== false,
  );
}

/** Projects Core's durable BuilderModuleState into Builder's ProjectData shape. */
export function projectDataFromModuleState(
  state: BuilderModuleState,
): ProjectData {
  return {
    artifacts: state.artifacts.map((artifact) => ({
      ...artifact,
      versions: [...artifact.versions],
    })),
    values: { ...state.values },
    plan: state.plan,
    stepAddedSeq: state.stepAddedSeq,
    following: [...state.following],
    runs: state.children.map((child) => ({ ...child })),
    rules: [...state.rules],
    ...(state.appSavedAt !== undefined ? { appSavedAt: state.appSavedAt } : {}),
    ...(state.removal !== undefined ? { removal: state.removal } : {}),
  };
}

/** Reads a project's durable data from Core without creating a run if none exists. */
export async function readExistingProjectData(
  projectId: string,
  core: Core,
): Promise<ProjectData> {
  return projectDataFromModuleState(
    (await core.readSnapshotByProject(projectId)).state,
  );
}

/** Finds an artifact by id, or the latest artifact of a given kind. */
export function findArtifact(
  data: ProjectData,
  idOrKind: string,
): Artifact | undefined {
  return (
    data.artifacts.find((artifact) => artifact.artifactId === idOrKind) ??
    data.artifacts.findLast((artifact) => artifact.kind === idOrKind)
  );
}

function clipBytes(text: string, bytes: number): string {
  const { read } = new TextEncoder().encodeInto(text, new Uint8Array(bytes));
  return text.slice(0, read);
}

/** The title an attached file's nth copy is kept under, its stem cut so the name fits on disk. */
function copyTitle(title: string, copy: number): string {
  const suffix = copy === 1 ? "" : `-${String(copy)}`;
  const { name, ext } = parse(title);
  const tail = `${suffix}${ext}`;
  if (Buffer.byteLength(tail) >= MAX_NAME_BYTES)
    return `${clipBytes(title, MAX_NAME_BYTES - suffix.length)}${suffix}`;
  return `${clipBytes(name, MAX_NAME_BYTES - Buffer.byteLength(tail))}${tail}`;
}

// Names are compared without case, as on a macOS disk.
function freeTitle(materials: readonly Artifact[], title: string): string {
  const taken = new Set(materials.map((held) => held.title.toLowerCase()));
  let copy = 1;
  while (taken.has(copyTitle(title, copy).toLowerCase())) copy++;
  return copyTitle(title, copy);
}

/** The artifact's version of this number, or its latest. */
export const versionOf = (artifact: Artifact, version?: number) =>
  version === undefined
    ? artifact.versions.at(-1)
    : artifact.versions.find((each) => each.version === version);

/** Reads one blob's bytes from `runId`, or undefined when absent or erased. */
export async function readRunBytes(
  core: Core,
  runId: string,
  descriptor: BlobDescriptor,
): Promise<Uint8Array | undefined> {
  try {
    return await readAll(await core.runtime.bytes(runId).open(descriptor));
  } catch (error) {
    if (error instanceof BytesAbsent) return undefined;
    throw error;
  }
}

/** Reads one blob's bytes from `projectId`'s Core run, or undefined when absent or erased. */
export async function readProjectBytes(
  core: Core,
  projectId: string,
  descriptor: BlobDescriptor,
): Promise<Uint8Array | undefined> {
  const runId = await core.findProjectRun(projectId);
  if (!runId) return undefined;
  return readRunBytes(core, runId, descriptor);
}

type Read<Kept> = (
  artifact: Artifact,
  version?: number,
) => Promise<({ version: ArtifactVersion } & Kept) | undefined>;
/** Reads a saved version's content, or with `app` the files of a saved app. */
export type ArtifactReader = Read<{ content: string }> & {
  app: Read<{ files: AppFiles }>;
};

/** Reads one version's stored content for an artifact of the project. */
export async function readArtifactContent(
  core: Core,
  projectId: string,
  artifact: Artifact,
  version?: number,
): Promise<{ version: ArtifactVersion; content: string } | undefined> {
  const entry = versionOf(artifact, version);
  if (entry?.app) {
    const saved = await artifactReader(core, projectId).app(artifact, version);
    return saved && { version: entry, content: appContent(saved.files) };
  }
  if (!entry?.blob) return undefined;
  const raw = await readProjectBytes(core, projectId, entry.blob);
  if (!raw) return undefined;
  // Keeps a leading byte-order mark, so an attached text file reads back as its own bytes.
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  return { version: entry, content: decoder.decode(raw) };
}

/** Binds reading saved versions to one project. */
export function artifactReader(core: Core, projectId: string): ArtifactReader {
  return Object.assign(
    (artifact: Artifact, version?: number) =>
      readArtifactContent(core, projectId, artifact, version),
    {
      app: async (artifact: Artifact, version?: number) => {
        const entry = versionOf(artifact, version);
        const files =
          entry &&
          (await unpackApp(artifact.versions, entry, (blob) =>
            readProjectBytes(core, projectId, blob),
          ));
        return files && { version: entry, files };
      },
    },
  );
}

function addWorkedStretch(entry: RunRecord, at: string): number {
  const prior = entry.workedMs ?? 0;
  if (entry.status !== "running") return prior;
  const delta = Date.parse(at) - Date.parse(entry.stretchAt);
  return prior + (Number.isFinite(delta) && delta > 0 ? delta : 0);
}

function persistedChild(entry: RunRecord): ChildMeta {
  const { lastActivity: _a, lastActivityAt: _b, origins, ...rest } = entry;
  const merged = mergeOrigins(origins);
  return merged.length > 0 ? { ...rest, origins: merged } : rest;
}

function nextChildForChange(
  runs: readonly RunRecord[],
  change: RunLifecycleChange,
  at: string,
  activeTurnOrigins: readonly WorkOrigin[],
): ChildMeta | undefined {
  if (change.type === "run.started") {
    if (runs.some((r) => r.runId === change.run.runId)) return undefined;
    const origins = mergeOrigins(activeTurnOrigins, [
      { plugin: change.run.plugin, action: change.run.action },
    ]);
    return {
      ...change.run,
      origins,
      status: "running",
      state: "working",
      startedAt: at,
      stretchAt: at,
      workedMs: 0,
    };
  }
  const entry = runs.find((r) => r.runId === change.runId);
  if (!entry) return undefined;
  if (change.type === "run.paused") {
    if (entry.status !== "running") return undefined;
    return {
      ...persistedChild(entry),
      status: "paused",
      state: "waiting",
      workedMs: addWorkedStretch(entry, at),
      pausedReason: change.reason,
    };
  }
  if (change.type === "run.continued") {
    if (entry.status !== "paused") return undefined;
    const { pausedReason: _pausedReason, ...rest } = persistedChild(entry);
    return {
      ...rest,
      status: "running",
      state: "working",
      minutes: change.minutes,
      stretchAt: at,
    };
  }
  if (entry.status !== "running" && entry.status !== "paused") return undefined;
  return {
    ...persistedChild(entry),
    status: change.status,
    state: "waiting",
    workedMs: addWorkedStretch(entry, at),
    endedAt: at,
    ...(change.error !== undefined ? { error: change.error } : {}),
  };
}

type RecordChange = Exclude<
  Change,
  RunLifecycleChange | { type: "run.activity" }
>;

/** Keeps changes in Core for a project that no session has open. */
export async function recordUnopened(
  core: Core,
  projectId: string,
  changes: readonly RecordChange[],
): Promise<void> {
  const runId = await core.findProjectRun(projectId);
  if (runId === undefined) return;
  for (const change of changes)
    await core.commitInput(
      runId,
      toCoreInput(change, new Date().toISOString()),
    );
}

function toCoreInput(change: RecordChange, at: string) {
  switch (change.type) {
    case "artifact.filed":
      return builderModule.inputs.artifactFiled(
        {
          artifactId: change.artifactId,
          kind: change.kind,
          title: change.title,
          version: change.version,
        },
        { id: inputId("artifact-filed") },
      );
    case "artifact.approved":
      return builderModule.inputs.artifactApproved(
        {
          artifactId: change.artifactId,
          version: change.version,
          approvedAt: at,
          ...(change.from ? { from: change.from } : {}),
        },
        { id: inputId("artifact-approved") },
      );
    case "artifact.removed":
      return builderModule.inputs.artifactRemoved(
        { artifactId: change.artifactId },
        { id: inputId("artifact-removed") },
      );
    case "plan.saved":
      return builderModule.inputs.planSaved(
        { plan: change.plan },
        { id: inputId("plan-saved") },
      );
    case "following.set":
      return builderModule.inputs.followingSet(
        { handles: change.handles },
        { id: inputId("following-set") },
      );
    case "values.saved":
      return builderModule.inputs.valuesSaved(
        { values: change.values },
        { id: inputId("values-saved") },
      );
    case "rule.added":
      return builderModule.inputs.ruleAdded(
        { rule: change.rule },
        { id: inputId("rule-added") },
      );
    case "rule.removed":
      return builderModule.inputs.ruleRemoved(
        { id: change.id },
        { id: inputId("rule-removed") },
      );
    case "app.saved":
      return builderModule.inputs.appSaved(
        { at },
        { id: inputId("app-saved") },
      );
    case "removal.started":
      return builderModule.inputs.removalStarted(
        { at, blockers: change.blockers },
        { id: inputId("removal-started") },
      );
    case "removal.action.started":
      return builderModule.inputs.preRemovalActionStarted(
        { key: change.key, at },
        { id: inputId("removal-action-started") },
      );
    case "removal.checked":
      return builderModule.inputs.preRemovalChecked(
        { at, outcome: change.outcome, remaining: change.remaining },
        { id: inputId("removal-checked") },
      );
    case "removal.cancelled":
      return builderModule.inputs.removalCancelled(
        { at },
        { id: inputId("removal-cancelled") },
      );
  }
}

/** One project: its Core-backed state, conversation log, gates, and filed artifact blobs. */
export class Project {
  private folded: ProjectData = projectDataFromModuleState(
    emptyBuilderModuleState(),
  );
  private currentOpenQuestions: readonly Question[] = [];
  private turnOrigins: readonly WorkOrigin[] = [];
  private events: Stamped<ProjectEvent>[] = [];
  private coreHead = 0;
  private notifiedCount = 0;
  private turnActive = false;
  private lastPlanSignal = "";
  private readonly handoffs = new Map<symbol, readonly WorkOrigin[]>();
  private listeners = new Set<(heard: Heard) => void>();
  private readonly childActivity = new Map<
    string,
    { lastActivity: string; lastActivityAt: string }
  >();
  private readonly enqueueWrite = createSerialQueue();
  private readonly enqueueSync = createSerialQueue();

  private constructor(
    readonly id: string,
    readonly root: string,
    readonly coreRunId: string,
    private readonly core: Core,
  ) {}

  static async open(
    id: string,
    root: string,
    core: Core,
    options: EnsureProjectRunOptions,
  ): Promise<Project> {
    const coreRunId = await core.ensureProjectRun(id, options);
    const project = new Project(id, root, coreRunId, core);
    await project.sync(false);
    project.notifiedCount = project.events.length;
    project.turnActive = project.busy();
    project.lastPlanSignal = project.planSignal();
    return project;
  }

  private planSignal(): string {
    const origins = this.activeWorkOrigins()
      .map((origin) => `${origin.plugin}/${origin.action}`)
      .join(",");
    return `${this.working() ? "1" : "0"}|${origins}`;
  }

  private emitPlanIfChanged(): void {
    const next = this.planSignal();
    if (next === this.lastPlanSignal) return;
    this.lastPlanSignal = next;
    this.live({ type: "plan.changed" });
  }

  private applyChildActivity(): void {
    if (this.childActivity.size === 0) return;
    this.folded = {
      ...this.folded,
      runs: this.folded.runs.map((run) => {
        const activity = this.childActivity.get(run.runId);
        return activity ? { ...run, ...activity } : run;
      }),
    };
  }

  /** Refreshes cached module state and projected conversation log from one hydrated Core snapshot. */
  sync(notify = true): Promise<void> {
    return this.enqueueSync(async () => {
      const { state, turnOrigins, log, openQuestions, head } =
        await this.core.readSnapshot(this.coreRunId);
      this.folded = projectDataFromModuleState(state);
      this.applyChildActivity();
      this.turnOrigins = turnOrigins;
      this.currentOpenQuestions = openQuestions;
      this.events = log;
      this.coreHead = head;
      if (notify) {
        this.notifyNewEvents();
        this.emitPlanIfChanged();
      } else {
        this.lastPlanSignal = this.planSignal();
      }
    });
  }

  private notifyNewEvents(): void {
    if (this.notifiedCount > this.events.length) {
      this.notifiedCount = this.events.length;
      return;
    }
    while (this.notifiedCount < this.events.length) {
      const event = this.events[this.notifiedCount];
      this.notifiedCount += 1;
      if (!event) continue;
      for (const listener of this.listeners) listener({ kept: event });
    }
  }

  /** Subscribes to Core's live event stream for this project run. */
  startWatching(
    onWatchEvent?: (event: ProjectCoreWatchEvent) => void,
  ): () => void {
    return this.core.watch(this.coreRunId, this.coreHead, (watchEvent) => {
      void (async () => {
        try {
          await this.sync(true);
          onWatchEvent?.(watchEvent);
          if (watchEvent.kind === "records") {
            this.live({ type: "records.changed" });
          } else if (watchEvent.kind === "waking") {
            if (!this.turnActive) {
              this.turnActive = true;
              this.live({ type: "message.run.started" });
            }
          } else if (watchEvent.kind === "settling") {
            if (this.turnActive) {
              this.turnActive = false;
              this.live({ type: "message.run.ended" });
            }
          }
        } catch {
          // Ignore sync failures after close/delete.
        }
      })();
    });
  }

  /** The records now: every change so far, projected from Core builderModule. */
  get data(): ProjectData {
    return this.folded;
  }

  private async commitAndSync(
    input: Parameters<Core["commitInput"]>[1],
  ): Promise<void> {
    await this.core.commitInput(this.coreRunId, input);
    await this.sync(true);
  }

  private async commitChange(change: Change): Promise<void> {
    const at = new Date().toISOString();
    if (change.type === "run.activity") {
      this.childActivity.set(change.runId, {
        lastActivity: change.text,
        lastActivityAt: at,
      });
      this.applyChildActivity();
      this.live({ type: "records.changed" });
      return;
    }
    if (
      change.type === "run.started" ||
      change.type === "run.paused" ||
      change.type === "run.continued" ||
      change.type === "run.ended"
    ) {
      const child = nextChildForChange(
        this.folded.runs,
        change,
        at,
        mergeOrigins(this.turnOrigins, this.handoffOrigins()),
      );
      if (!child) return;
      await this.commitAndSync(
        builderModule.inputs.childSaved(
          { child },
          { id: inputId(`child-${change.type.slice(4)}-${child.runId}`) },
        ),
      );
      this.live({ type: "records.changed" });
      return;
    }
    await this.commitAndSync(toCoreInput(change, at));
    this.live({ type: "records.changed" });
  }

  /** Keeps one change in Core, syncs state, and tells watchers something moved. */
  record(change: Change): Promise<void> {
    return this.enqueueWrite(() => this.commitChange(change));
  }

  history(): readonly Stamped<ProjectEvent>[] {
    return this.events;
  }

  subscribe(listener: (heard: Heard) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Whether the coordinator has a waking message it has not finished with in Core. */
  busy(): boolean {
    return wakingUnhandled(this.events).length > 0;
  }

  /** Whether the coordinator is actively working in Core or inside a live handoff. */
  working(): boolean {
    return this.busy() || this.hasActiveHandoff();
  }

  /** Registers an in-memory handoff origin until the waking note commits, errors, or stops. */
  beginHandoff(origins: readonly WorkOrigin[]): symbol {
    const token = Symbol("handoff");
    this.handoffs.set(token, mergeOrigins(origins));
    this.emitPlanIfChanged();
    return token;
  }

  /** Clears one in-memory handoff registered by `beginHandoff`. */
  endHandoff(token: symbol): void {
    if (!this.handoffs.delete(token)) return;
    this.emitPlanIfChanged();
  }

  /** Drops every in-memory handoff immediately (used on user Stop). */
  clearHandoffs(): void {
    if (this.handoffs.size === 0) return;
    this.handoffs.clear();
    this.emitPlanIfChanged();
  }

  hasActiveHandoff(): boolean {
    return this.handoffs.size > 0;
  }

  handoffOrigins(): WorkOrigin[] {
    return mergeOrigins(...this.handoffs.values());
  }

  /** Active work origins across Core turn origins, handoffs, and running specialists (excludes open questions). */
  activeWorkOrigins(): WorkOrigin[] {
    const running = this.folded.runs.filter((run) => run.status === "running");
    return mergeOrigins(
      this.turnOrigins,
      this.handoffOrigins(),
      ...running.flatMap((run) => [
        run.origins,
        [{ plugin: run.plugin, action: run.action }],
      ]),
    );
  }

  /** Passes a live event to whoever watches, without keeping it. */
  live(event: LiveEvent): void {
    for (const listener of this.listeners) listener({ run: event });
  }

  async ask(question: Omit<Question, "id" | "origins">): Promise<Question> {
    const parsed = AskedQuestion(question.asked);
    if (parsed instanceof type.errors)
      throw new Error(`Invalid question: ${parsed.summary}`);
    const id = `q-${crypto.randomUUID().slice(0, 8)}`;
    const origins = this.handoffOrigins();
    await this.commitAndSync(
      builderModule.inputs.openQuestion(
        {
          questionId: id,
          asked: parsed,
          ...(question.resume ? { resume: question.resume } : {}),
          ...(origins.length > 0 ? { origins } : {}),
          at: new Date().toISOString(),
        },
        { id: inputId(`open-question-${id}`) },
      ),
    );
    return (
      this.currentOpenQuestions.find((open) => open.id === id) ?? {
        ...question,
        asked: parsed,
        ...(origins.length > 0 ? { origins } : {}),
        id,
      }
    );
  }

  async answer(id: string, given: QuestionAnswer): Promise<void> {
    await this.core.answerGate(
      { runId: this.coreRunId, gateId: `${PROJECT_GATE_PREFIX}${id}` },
      { content: given },
    );
    await this.sync(true);
  }

  /** Only a waking note carries its attachments: one that waits is delivered as its text. */
  async note(
    text: string,
    wakes = true,
    contextPrefix?: string,
    attachments: readonly Attachment[] = [],
    origins?: readonly WorkOrigin[],
  ): Promise<Stamped<ProjectEvent> | undefined> {
    const tagged =
      wakes && origins !== undefined && origins.length > 0
        ? mergeOrigins(origins)
        : undefined;
    await this.commitAndSync(
      builderModule.inputs.noteRecorded(
        {
          text,
          wakes,
          at: new Date().toISOString(),
          ...(contextPrefix !== undefined && contextPrefix !== ""
            ? { contextPrefix }
            : {}),
          ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
          ...(tagged !== undefined ? { origins: tagged } : {}),
        },
        { id: inputId("note") },
      ),
    );
    return this.events.findLast(
      (event) => event.type === "note" && event.text === text,
    );
  }

  async message(
    text: string,
    contextPrefix?: string,
    attachments?: readonly Attachment[],
  ): Promise<{ seq: number; at: string }> {
    const committed = await this.core.pushMessage(
      this.coreRunId,
      text,
      contextPrefix,
      attachments,
    );
    await this.sync(true);
    const recorded = this.events.findLast(
      (event) =>
        event.type === "message" &&
        event.from === "person" &&
        event.text === text,
    );
    return recorded
      ? { seq: recorded.seq, at: recorded.at }
      : { seq: committed.seq, at: committed.at };
  }

  recordShell(id: string, command: string): Promise<void> {
    return this.commitAndSync(
      builderModule.inputs.shellRecorded(
        { id, command, status: "running", at: new Date().toISOString() },
        { id: inputId(`shell-start-${id}`) },
      ),
    );
  }

  recordShellDone(
    id: string,
    command: string,
    output: string,
    code: number,
  ): Promise<void> {
    return this.commitAndSync(
      builderModule.inputs.shellRecorded(
        {
          id,
          command,
          status: "done",
          output,
          code,
          at: new Date().toISOString(),
        },
        { id: inputId(`shell-done-${id}`) },
      ),
    );
  }

  recordError(text: string): Promise<void> {
    return this.commitAndSync(
      builderModule.inputs.errorReported(
        { text, at: new Date().toISOString() },
        { id: inputId("error-reported") },
      ),
    );
  }

  openQuestions(): Question[] {
    return [...this.currentOpenQuestions];
  }

  /**
   * Files content as the next version of the artifact with this id, or else of this kind (and, for
   * options, this title). A plain file of no kind is a new artifact unless its id is given.
   */
  file(
    entry: {
      kind: string;
      title: string;
      /** An app is filed as its files, or as the whole bundle an import brings. */
      content: string | AppFiles;
      artifactId?: string;
      files?: VersionFiles;
      openQuestions?: unknown;
      approaches?: unknown;
    },
    writtenFor?: { step: string },
  ): Promise<FiledArtifact> {
    return this.enqueueWrite(async () => {
      const byTitle = entry.kind === "design_option";
      let artifact: (typeof this.data.artifacts)[number] | undefined;
      if (entry.artifactId !== undefined) {
        artifact = this.data.artifacts.find(
          (candidate) => candidate.artifactId === entry.artifactId,
        );
      } else if (entry.kind !== FILE_KIND) {
        artifact = this.data.artifacts.find(
          (candidate) =>
            candidate.kind === entry.kind &&
            (!byTitle || candidate.title === entry.title),
        );
      }
      if (entry.artifactId !== undefined && !artifact)
        throw new Error(`${entry.artifactId} is not filed`);
      const artifactId =
        artifact?.artifactId ?? `a-${crypto.randomUUID().slice(0, 12)}`;
      const { content } = entry;
      const last = artifact?.versions.at(-1);
      const stored =
        typeof content === "string"
          ? {
              sha256: sha256(
                entry.files
                  ? `${entry.files.id}:${String(entry.files.version)}:${content}`
                  : content,
              ),
              // An app's content is its JSON bundle; every other kind's is Markdown.
              blob: bytes(
                new TextEncoder().encode(content),
                entry.kind === APP_KIND ? "application/json" : "text/markdown",
              ),
            }
          : await packApp(content, last, (blob) =>
              readRunBytes(this.core, this.coreRunId, blob),
            );
      const hash = stored.sha256;
      // Same content under a new title is a rename: record it, but keep the version.
      const sameContent = last?.sha256 === hash;
      if (sameContent && artifact?.title === entry.title)
        return {
          artifactId,
          kind: entry.kind,
          title: entry.title,
          version: last.version,
          sha256: hash,
        };
      const version = sameContent ? last.version : (last?.version ?? 0) + 1;
      const filedAt = new Date().toISOString();
      await this.commitChange({
        type: "artifact.filed",
        artifactId,
        kind: entry.kind,
        title: entry.title,
        version: {
          version,
          filedAt,
          ...stored,
          ...(writtenFor
            ? { writtenFor: { step: writtenFor.step, version, at: filedAt } }
            : {}),
          ...(entry.openQuestions !== undefined
            ? { openQuestions: entry.openQuestions }
            : {}),
          ...(entry.approaches !== undefined
            ? { approaches: entry.approaches }
            : {}),
          ...(entry.files ? { files: entry.files } : {}),
        },
      });
      return {
        artifactId,
        kind: entry.kind,
        title: entry.title,
        version,
        sha256: hash,
      };
    });
  }

  /**
   * Keeps a file the person attached. It never replaces another: a taken name gets a number, and the
   * same bytes under the same name stay one file. `write` puts it in the project's folder before the
   * artifact is published, so a failed write leaves no artifact.
   */
  attach(
    file: { title: string; bytes: Uint8Array },
    write: (title: string) => Promise<void>,
  ): Promise<AttachedFile> {
    return this.enqueueWrite(async () => {
      const kind = MATERIAL_KIND;
      const hash = sha256(file.bytes);
      const materials = this.data.artifacts.filter(
        (artifact) => artifact.kind === kind,
      );
      const wanted = file.title.toLowerCase();
      const same = materials.find((held) => {
        const latest = held.versions.at(-1);
        const name = latest?.attachedAs ?? held.title;
        return latest?.sha256 === hash && name.toLowerCase() === wanted;
      });
      if (same) {
        const version = same.versions.at(-1)?.version ?? 1;
        await write(same.title);
        return {
          artifactId: same.artifactId,
          kind,
          title: same.title,
          version,
          sha256: hash,
        };
      }
      const artifactId = `a-${crypto.randomUUID().slice(0, 12)}`;
      const title = freeTitle(materials, file.title);
      const version = 1;
      await write(title);
      await this.commitChange({
        type: "artifact.filed",
        artifactId,
        kind,
        title,
        version: {
          version,
          sha256: hash,
          filedAt: new Date().toISOString(),
          attachedAs: file.title,
          blob: bytes(file.bytes, materialMediaType(file.bytes, title)),
        },
      });
      return { artifactId, kind, title, version, sha256: hash };
    });
  }

  /** The file the person attached under this artifact id, until they take it back. */
  material(artifactId: string): Artifact | undefined {
    return this.data.artifacts.find(
      (artifact) =>
        artifact.kind === MATERIAL_KIND && artifact.artifactId === artifactId,
    );
  }

  /** The attached files with these artifact ids that models can read as inline media. */
  attachments(artifactIds: readonly string[]): Attachment[] {
    return artifactIds.flatMap((artifactId) => {
      const material = this.material(artifactId);
      const blob = material?.versions.at(-1)?.blob;
      return material &&
        blob &&
        blob.size <= MAX_INLINE_ATTACHMENT_BYTES &&
        MODEL_MEDIA_TYPES.has(blob.mediaType)
        ? [{ name: material.title, ...blob }]
        : [];
    });
  }

  /** Takes an attached file back, its copies on disk first, so its name is free only once they are gone. */
  detach(
    artifactId: string,
    remove: (title: string) => Promise<void>,
  ): Promise<Artifact | undefined> {
    return this.enqueueWrite(async () => {
      const material = this.data.artifacts.find(
        (artifact) =>
          artifact.artifactId === artifactId && artifact.kind === MATERIAL_KIND,
      );
      if (!material) return undefined;
      await remove(material.title);
      await this.commitChange({ type: "artifact.removed", artifactId });
      return material;
    });
  }

  artifact(idOrKind: string): Artifact | undefined {
    return findArtifact(this.data, idOrKind);
  }

  content(
    artifact: Artifact,
    version?: number,
  ): Promise<{ version: ArtifactVersion; content: string } | undefined> {
    return readArtifactContent(this.core, this.id, artifact, version);
  }

  /** The files of the saved app. */
  appFiles(app: Artifact) {
    return artifactReader(this.core, this.id).app(app);
  }

  approve(
    artifactId: string,
    version: number,
    from?: "pane" | "screen",
  ): Promise<boolean> {
    return this.enqueueWrite(async () => {
      const artifact = this.data.artifacts.find(
        (candidate) => candidate.artifactId === artifactId,
      );
      if (!artifact) throw new Error(`${artifactId} is not filed`);
      if (!artifact.versions.some((each) => each.version === version)) {
        throw new Error(`${artifactId} has no version ${String(version)}`);
      }
      if (
        from !== "screen" &&
        isDocumentKind(artifact.kind) &&
        artifact.versions.at(-1)?.version !== version
      ) {
        throw new StaleDocumentVersionError();
      }
      if (
        artifact.approvedVersion !== undefined &&
        artifact.approvedVersion >= version
      ) {
        return false;
      }
      await this.commitChange({
        type: "artifact.approved",
        artifactId,
        version,
        ...(from ? { from } : {}),
      });
      return true;
    });
  }
}

export {
  ArtifactVersion,
  type Artifact,
  type Change,
  type Heard,
  type Input,
  type ProjectData,
  type ProjectEvent,
  type Question,
  type RunRecord,
  type Stamped,
};
