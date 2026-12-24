import { actionSteps } from "@corbits-builder/plan";
import type { ConversationStatus } from "@corbits-builder/schemas/conversation";
import type { ProjectStanding } from "@corbits-builder/schemas/notifications";
import type {
  ApprovalGates,
  PlanViewStep,
} from "@corbits-builder/schemas/plan";
import { createSerialQueue } from "../db/serial-queue.ts";
import type { ProjectRecord } from "../db/store.ts";
import { pendingDocumentApproval } from "./plan.ts";
import { streamStatusPayload } from "./project-routes-helpers.ts";
import type { ProjectData, Question } from "./project-types.ts";
import type { Session } from "./session.ts";

type Stands = Pick<ProjectStanding, "state" | "text" | "choice">;
type Followed = {
  record: ProjectRecord;
  session: Session;
  unsubscribe: () => void;
  /** Something was heard since the last look. */
  stale: boolean;
  /** The plan steps already done, to tell a step that completes from one that had. */
  steps: Map<string, string>;
  /** How often the person had pressed Stop when it was last seen working. */
  stops?: number;
  stands?: Stands;
};

const TEXT_LIMIT = 200;
const SOON_MS = 50;

const about = (text: string | undefined) =>
  text === undefined ? {} : { text: text.slice(0, TEXT_LIMIT) };

function startOfReply(session: Session): string | undefined {
  const last = session.project
    .history()
    .findLast((event) => event.type === "message");
  if (last?.type !== "message" || last.from !== "builder") return undefined;
  // A notification shows Markdown signs as they are.
  const said = last.text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#+|>|[-*])\s+/gm, "")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return said || undefined;
}

const doneSteps = (steps: readonly PlanViewStep[]) =>
  new Map(
    actionSteps(steps)
      // Not `finished`: that also holds for steps that were skipped or cancelled.
      .filter((each) => each.state === "done")
      .map(({ id, title }) => [id, title]),
  );

const reportFailure = (projectId: string, cause: unknown) =>
  process.stderr.write(`standing of ${projectId} failed: ${String(cause)}\n`);

/** Where one session stands, the first that holds; undefined when it asks nothing and does nothing. */
export function sessionStanding(
  {
    data,
    questions,
    steps,
    approvalGates,
  }: {
    data: ProjectData;
    /** Only the open ones. */
    questions: readonly Pick<Question, "asked" | "id">[];
    steps: readonly PlanViewStep[];
    approvalGates: ApprovalGates;
  },
  { status, error }: { status: ConversationStatus; error?: string },
): Stands | undefined {
  const question = questions[0];
  if (question) {
    // A screen has no words of its own to repeat.
    const { asked, id: questionId } = question;
    const [prompt, ...more] = "plugin" in asked ? [] : asked.questions;
    // One pick from a few options is answered whole by naming the option. Not a question too
    // long to be told whole: the person must read all of it before they answer.
    const choice =
      prompt &&
      more.length === 0 &&
      !prompt.multiple &&
      prompt.options.length > 0 &&
      prompt.question.length <= TEXT_LIMIT
        ? { questionId, promptId: prompt.id, options: prompt.options }
        : undefined;
    return {
      state: "question",
      ...about(prompt?.question),
      ...(choice && { choice }),
    };
  }
  // Before an approval: a document Builder is revising does not wait on the person, and its next
  // version is news again.
  if (status === "working") return { state: "working" };
  const pending = pendingDocumentApproval(data, steps, approvalGates);
  if (pending) return { state: "approval", ...about(pending.title) };
  if (status === "error") return { state: "error", ...about(error) };
  return undefined;
}

/**
 * Where every project stands, worked out in one place. A project without a session is read once
 * and keeps that standing until a session opens: a read holds its whole log, so a changed approval
 * setting does not read it again.
 */
export class Standings {
  private readonly followed = new Map<string, Followed>();
  /** The projects without a session that were read, each with where it stood. */
  private readonly unopened = new Map<string, { stands?: Stands }>();
  /**
   * The workspaces someone asked about, each with the first reading of its unopened projects:
   * only theirs are read.
   */
  private readonly asked = new Map<string, Promise<void>>();
  private readonly oneAtATime = createSerialQueue();
  private readonly listeners = new Set<() => void>();
  private byTenant = new Map<string, ProjectStanding[]>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    /** Every project's record, as the store holds it now. */
    private readonly records: () => readonly ProjectRecord[],
    /** Where a project without a session stands, from what was kept of it. */
    private readonly read: (
      record: ProjectRecord,
    ) => Promise<Stands | undefined>,
  ) {}

  opened(record: ProjectRecord, session: Session): void {
    // The session takes over; what it leaves behind is read again once it has closed.
    this.unopened.delete(record.projectId);
    const project: Followed = {
      record,
      session,
      unsubscribe: session.project.subscribe((heard) => {
        // A streamed chunk moves no standing, and comes too often to look again for.
        if ("run" in heard && heard.run.type === "message.delta") return;
        project.stale = true;
        this.changed();
      }),
      stale: true,
      steps: doneSteps(session.planSteps()),
    };
    this.followed.set(record.projectId, project);
    this.changed();
  }

  closed(projectId: string): void {
    this.followed.get(projectId)?.unsubscribe();
    this.followed.delete(projectId);
    this.changed();
  }

  /** Someone in the workspace looked at it: it is no longer "done", for anyone. */
  seen(tenantId: string, projectId: string): void {
    const project = this.followed.get(projectId);
    if (project?.record.tenantId !== tenantId) return;
    if (project.stands?.state !== "done") return;
    delete project.stands;
    this.changed();
  }

  /**
   * Something outside the sessions changed, such as a title or an approval setting: look at the
   * open sessions again. An unopened project that was read keeps its standing.
   */
  reread(): void {
    for (const project of this.followed.values()) project.stale = true;
    // A project that was restored or brought in has no session yet.
    this.pickUp();
    this.changed();
  }

  /** Tells the listeners soon. A pending telling is kept, so steady events cannot put it off. */
  changed(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.tell();
    }, SOON_MS);
  }

  /** The workspace's projects that have a standing: those opened, in that order, then the others. */
  of(tenantId: string): ProjectStanding[] {
    return this.byTenant.get(tenantId) ?? [];
  }

  /** Settles once the workspace's unopened projects were read for the first time and are listed. */
  pickedUp(tenantId: string): Promise<void> {
    const first = this.asked.get(tenantId);
    if (first) return first;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.asked.set(tenantId, promise);
    this.pickUp();
    // Behind the reads in the queue. Listed here, not soon, so the first feed already holds them.
    void this.oneAtATime(async () => {
      this.tell();
      resolve();
    });
    return promise;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** One at a time, since a read holds the project's whole log. */
  private pickUp(): void {
    for (const record of this.records()) {
      const { projectId, tenantId, status } = record;
      if (
        status !== "active" ||
        !this.asked.has(tenantId) ||
        this.followed.has(projectId) ||
        this.unopened.has(projectId)
      )
        continue;
      // A session that opens meanwhile drops this, so what the read finds is never listed.
      const project: { stands?: Stands } = {};
      this.unopened.set(projectId, project);
      void this.oneAtATime(async () => {
        // No await in a read waits on I/O, so without this the queued reads run back to back and
        // no request is served until the last one ends.
        await new Promise((next) => setImmediate(next));
        try {
          const stands = await this.read(record);
          if (!stands) return;
          project.stands = stands;
          this.changed();
        } catch (cause) {
          reportFailure(projectId, cause);
        }
      });
    }
  }

  private look(project: Followed): void {
    const { session, stands: was } = project;
    const steps = session.planSteps();
    const done = doneSteps(steps);
    const completed = [...done].findLast(([id]) => !project.steps.has(id));
    project.steps = done;
    const now = sessionStanding(
      {
        data: session.project.data,
        questions: session.project.openQuestions(),
        steps,
        approvalGates: session.facts().approvalGates,
      },
      streamStatusPayload(session),
    );
    if (now?.state === "working") {
      if (!session.isStopping) project.stops = session.stopEpoch;
      // The step that completed stays the news until the next one does or the work stops.
      const step =
        completed?.[1] ?? (was?.state === "working" ? was.text : undefined);
      project.stands = { state: "working", ...about(step) };
    } else if (now) project.stands = now;
    // Work the person stopped has no answer to tell of.
    else if (was?.state === "working" && project.stops === session.stopEpoch)
      project.stands = { state: "done", ...about(startOfReply(session)) };
    else if (was?.state !== "done") delete project.stands;
  }

  private tell(): void {
    const next = new Map<string, ProjectStanding[]>();
    const list = (record: ProjectRecord, stands: Stands) => {
      const { projectId, tenantId, title } = record;
      const standings = next.get(tenantId) ?? [];
      standings.push({ projectId, title, ...stands });
      next.set(tenantId, standings);
    };
    for (const [projectId, project] of this.followed) {
      if (project.stale) {
        project.stale = false;
        try {
          this.look(project);
        } catch (cause) {
          // This runs on a timer, where a throw would end the server; the last standing stays.
          reportFailure(projectId, cause);
        }
      }
      if (project.stands) list(project.record, project.stands);
    }
    // From the records, so a project that was archived or deleted is gone and a new title shows.
    for (const record of this.records()) {
      const stands = this.unopened.get(record.projectId)?.stands;
      if (stands && record.status === "active") list(record, stands);
    }
    this.byTenant = next;
    for (const listener of this.listeners) listener();
  }
}
