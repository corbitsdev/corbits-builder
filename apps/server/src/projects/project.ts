import { join } from "node:path";
import {
  MATERIAL_KIND,
  type DecidedApproval,
} from "@corbits-builder/schemas/artifact";
import type {
  AskedQuestion,
  QuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import {
  appendEvent,
  appendRecord,
  readBlob,
  readEvents,
  readRecords,
  writeBlob,
} from "../db/db.ts";
import { createSerialQueue } from "../db/serial-queue.ts";
import {
  ArtifactVersion,
  Change,
  Rule,
  type Artifact,
  type ProjectData,
  type RecordEntry,
  type RunRecord,
} from "./project-types.ts";

/** A question in front of the person. An execute call that opened a screen says how it resumes. */
export type Question = {
  id: string;
  asked: AskedQuestion;
  /** result: the answer is the call's result; rerun: the call runs again once answered. */
  resume?: { mode: "result" | "rerun"; call: Record<string, unknown> };
};

/**
 * The conversation as it happened. The log of these is what the interface's chat reads. The
 * coordinator's inbox is in it too: each person's message and Builder note, and handled once its turn
 * ends, so the coordinator is working exactly while one is not handled.
 */
export type ProjectEvent =
  | { type: "message"; from: "person" | "builder"; text: string }
  | { type: "note"; text: string }
  // `of` is the input's seq; every stored event carries its own seq.
  | { type: "handled"; of: number }
  | { type: "shell"; id: string; command: string }
  | { type: "shell-done"; id: string; output: string; code: number }
  | { type: "question"; question: Question }
  | { type: "answer"; id: string; answer: QuestionAnswer }
  | { type: "error"; text: string };

export type Stamped<E> = E & { seq: number; at: string };
export type Input = Stamped<
  | { type: "message"; from: "person"; text: string }
  | { type: "note"; text: string }
>;
export type Heard = { kept: Stamped<ProjectEvent> } | { run: unknown };

/** The kind of a file the coordinator saves without naming one. */
export const FILE_KIND = "file";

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

const empty = (): ProjectData => ({
  artifacts: [],
  values: {},
  plan: null,
  following: [],
  runs: [],
  checks: [],
  rules: [],
});

function withRun(
  data: ProjectData,
  runId: string,
  change: (run: RunRecord) => RunRecord,
): ProjectData {
  return {
    ...data,
    runs: data.runs.map((run) => (run.runId === runId ? change(run) : run)),
  };
}

/** The records after one more change. Pure: the same log always folds to the same records. */
export function apply(
  data: ProjectData,
  { change, at }: RecordEntry,
): ProjectData {
  switch (change.type) {
    case "run.started":
      return {
        ...data,
        runs: [
          ...data.runs,
          {
            ...change.run,
            status: "running",
            state: "working",
            startedAt: at,
            stretchAt: at,
          },
        ],
      };
    case "run.paused":
      return withRun(data, change.runId, (run) =>
        run.status === "running"
          ? {
              ...run,
              status: "paused",
              state: "waiting",
              pausedReason: change.reason,
            }
          : run,
      );
    case "run.continued":
      return withRun(data, change.runId, (run) => {
        if (run.status !== "paused") return run;
        const { pausedReason: _reason, ...rest } = run;
        return {
          ...rest,
          status: "running",
          state: "working",
          minutes: change.minutes,
          stretchAt: at,
        };
      });
    case "run.activity":
      return withRun(data, change.runId, (run) => ({
        ...run,
        lastActivity: change.text,
        lastActivityAt: at,
      }));
    case "run.ended":
      return withRun(data, change.runId, (run) =>
        run.status !== "running" && run.status !== "paused"
          ? run
          : {
              ...run,
              status: change.status,
              state: "waiting",
              endedAt: at,
              ...(change.error ? { error: change.error } : {}),
            },
      );
    case "artifact.filed": {
      const known = data.artifacts.some(
        (artifact) => artifact.artifactId === change.artifactId,
      );
      const artifacts = known
        ? data.artifacts.map((artifact) =>
            artifact.artifactId === change.artifactId
              ? {
                  ...artifact,
                  title: change.title,
                  versions: [...artifact.versions, change.version],
                }
              : artifact,
          )
        : [
            ...data.artifacts,
            {
              artifactId: change.artifactId,
              kind: change.kind,
              title: change.title,
              versions: [change.version],
            },
          ];
      return { ...data, artifacts };
    }
    case "artifact.approved":
      return {
        ...data,
        artifacts: data.artifacts.map((artifact) =>
          artifact.artifactId === change.artifactId
            ? { ...artifact, approvedVersion: change.version, approvedAt: at }
            : artifact,
        ),
      };
    case "artifact.removed":
      return {
        ...data,
        artifacts: data.artifacts.filter(
          (artifact) => artifact.artifactId !== change.artifactId,
        ),
      };
    case "values.saved":
      return { ...data, values: { ...data.values, ...change.values } };
    case "plan.saved":
      return { ...data, plan: change.plan };
    case "following.set":
      return { ...data, following: change.handles };
    case "rule.added":
      return { ...data, rules: [...data.rules, change.rule] };
    case "rule.removed":
      return {
        ...data,
        rules: data.rules.filter((rule) => rule.id !== change.id),
      };
  }
}

export const fold = (entries: readonly RecordEntry[], data = empty()) =>
  entries.reduce(apply, data);

/**
 * The approvals the person gave in the document pane or on a review screen (such as design review),
 * oldest first. An import's carries over without a source, so non-design imports stay out of the list.
 */
export function decidedApprovals(
  entries: readonly RecordEntry[],
): DecidedApproval[] {
  const filed = new Map<string, { kind: string; title: string }>();
  return entries.flatMap(({ seq, at, change }): DecidedApproval[] => {
    if (change.type === "artifact.filed")
      filed.set(change.artifactId, { kind: change.kind, title: change.title });
    if (change.type !== "artifact.approved") return [];
    const document = filed.get(change.artifactId);
    if (!document)
      throw new Error(
        `change ${String(seq)} approves ${change.artifactId}, which no earlier change files`,
      );
    if (
      change.from !== "pane" &&
      change.from !== "screen" &&
      document.kind !== "design"
    )
      return [];
    return [
      {
        approvalId: `approval-${String(seq)}`,
        toolName: "request_approval",
        toolArguments: {
          title: `${document.title} v${String(change.version)}`,
          kinds: [document.kind],
        },
        status: "approved",
        scope: "once",
        createdAt: at,
        resolvedAt: at,
        documents: [{ kind: document.kind, version: change.version }],
      },
    ];
  });
}

/** A project's change log as stored, each change checked against its shape. */
export async function readChanges(projectId: string): Promise<RecordEntry[]> {
  return (await readRecords(projectId)).map(({ seq, at, change }) => ({
    seq,
    at,
    change: Change.assert(change),
  }));
}

/** The project's folder on the host, which holds only its agents' workspaces. */
export const projectRoot = (dataDirectory: string, id: string) =>
  join(dataDirectory, "projects", id);

const sha256 = (content: string) =>
  new Bun.CryptoHasher("sha256").update(content).digest("hex");
const contentKey = (artifactId: string, version: number) =>
  `artifact:${artifactId}:${String(version)}`;

/** One project: its conversation log, its records, and its filed artifacts in SQLite. */
export class Project {
  private events: Stamped<ProjectEvent>[] = [];
  private changes: RecordEntry[] = [];
  private folded = empty();
  private listeners = new Set<(heard: Heard) => void>();
  private readonly enqueueWrite = createSerialQueue();
  private readonly enqueueEmit = createSerialQueue();

  private constructor(
    readonly id: string,
    readonly root: string,
  ) {}

  static async open(id: string, root: string): Promise<Project> {
    const project = new Project(id, root);
    project.events = await readLog(id);
    project.changes = await readChanges(id);
    project.folded = fold(project.changes);
    return project;
  }

  /** The records now: every change so far, folded. Read it; change it only through record. */
  get data(): ProjectData {
    return this.folded;
  }

  /** Every change to the records, in order, so any earlier state can be rebuilt. */
  changeLog(): readonly RecordEntry[] {
    return this.changes;
  }

  private async appendChange(change: Change): Promise<void> {
    const entry = {
      seq: this.changes.length + 1,
      at: new Date().toISOString(),
      change,
    };
    await appendRecord(this.id, entry.seq, change);
    this.changes.push(entry);
    this.folded = apply(this.folded, entry);
    for (const listener of this.listeners)
      listener({ run: { type: "records.changed" } });
  }

  /** Keeps one change, applies it, and tells watchers something moved. */
  record(change: Change): Promise<void> {
    return this.enqueueWrite(() => this.appendChange(change));
  }

  history(): readonly Stamped<ProjectEvent>[] {
    return this.events;
  }

  subscribe(listener: (heard: Heard) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: ProjectEvent): Promise<Stamped<ProjectEvent>> {
    return this.enqueueEmit(async () => {
      const stamped = {
        ...event,
        seq: this.events.length + 1,
        at: new Date().toISOString(),
      };
      await appendEvent(this.id, stamped.seq, stamped);
      this.events.push(stamped);
      for (const listener of this.listeners) listener({ kept: stamped });
      return stamped;
    });
  }

  /** Whether the coordinator has a message it has not finished with. */
  busy(): boolean {
    return unhandled(this.events).length > 0;
  }

  /** Passes a native inference event to whoever watches, without keeping it. */
  live(event: unknown): void {
    for (const listener of this.listeners) listener({ run: event });
  }

  async ask(question: Omit<Question, "id">): Promise<Question> {
    const asked = { ...question, id: `q-${crypto.randomUUID().slice(0, 8)}` };
    await this.emit({ type: "question", question: asked });
    return asked;
  }

  openQuestions(): Question[] {
    const answered = new Set(
      this.events.flatMap((event) =>
        event.type === "answer" ? [event.id] : [],
      ),
    );
    return this.events.flatMap((event) =>
      event.type === "question" && !answered.has(event.question.id)
        ? [event.question]
        : [],
    );
  }

  /**
   * Files content as the next version of the artifact with this id, or else of this kind (and, for
   * options, this title). A plain file of no kind is a new artifact unless its id is given.
   */
  file(
    entry: {
      kind: string;
      title: string;
      content: string;
      artifactId?: string;
      files?: { id: string; version: number };
      openQuestions?: unknown;
      approaches?: unknown;
    },
    writtenFor?: { step: string },
  ): Promise<{
    artifactId: string;
    kind: string;
    version: number;
    sha256: string;
  }> {
    return this.enqueueWrite(async () => {
      const byTitle =
        entry.kind === "design_option" || entry.kind === MATERIAL_KIND;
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
      const hash = sha256(
        entry.files
          ? `${entry.files.id}:${String(entry.files.version)}:${entry.content}`
          : entry.content,
      );
      const last = artifact?.versions.at(-1);
      if (last?.sha256 === hash)
        return {
          artifactId,
          kind: entry.kind,
          version: last.version,
          sha256: hash,
        };
      const version = (last?.version ?? 0) + 1;
      const filedAt = new Date().toISOString();
      await writeBlob(
        contentKey(artifactId, version),
        new TextEncoder().encode(entry.content),
      );
      await this.appendChange({
        type: "artifact.filed",
        artifactId,
        kind: entry.kind,
        title: entry.title,
        version: {
          version,
          sha256: hash,
          filedAt,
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
      return { artifactId, kind: entry.kind, version, sha256: hash };
    });
  }

  artifact(idOrKind: string): Artifact | undefined {
    return (
      this.data.artifacts.find(
        (artifact) => artifact.artifactId === idOrKind,
      ) ??
      this.data.artifacts.findLast((artifact) => artifact.kind === idOrKind)
    );
  }

  async content(
    artifact: Artifact,
    version?: number,
  ): Promise<{ version: ArtifactVersion; content: string } | undefined> {
    const entry =
      version === undefined
        ? artifact.versions.at(-1)
        : artifact.versions.find((each) => each.version === version);
    if (!entry) return undefined;
    const bytes = await readBlob(
      contentKey(artifact.artifactId, entry.version),
    );
    if (!bytes) return undefined;
    return { version: entry, content: new TextDecoder().decode(bytes) };
  }

  approve(
    artifactId: string,
    version: number,
    from?: "pane" | "screen",
  ): Promise<void> {
    return this.enqueueWrite(async () => {
      const artifact = this.data.artifacts.find(
        (candidate) => candidate.artifactId === artifactId,
      );
      if (!artifact) throw new Error(`${artifactId} is not filed`);
      if (!artifact.versions.some((each) => each.version === version)) {
        throw new Error(`${artifactId} has no version ${String(version)}`);
      }
      await this.appendChange({
        type: "artifact.approved",
        artifactId,
        version,
        ...(from ? { from } : {}),
      });
    });
  }
}

export const readLog = (projectId: string) =>
  readEvents<Stamped<ProjectEvent>>(projectId);

/** A project's records, or as they stood after change number `upTo`. */
export async function projectData(
  projectId: string,
  upTo = Number.POSITIVE_INFINITY,
): Promise<ProjectData> {
  return fold((await readChanges(projectId)).filter(({ seq }) => seq <= upTo));
}

export {
  ArtifactVersion,
  Change,
  Rule,
  type Artifact,
  type AskedQuestion,
  type ProjectData,
  type QuestionAnswer,
  type RecordEntry,
  type RunRecord,
};
