import { rm } from "node:fs/promises";
import { basename } from "node:path";
import type { Model } from "@corbits-builder/ai";
import { holdsApp } from "@corbits-builder/schemas/app-files";
import type { AppSnapshotState } from "@corbits-builder/schemas/artifact";
import { deliveredText } from "@corbits-builder/schemas/conversation";
import type { PlanView } from "@corbits-builder/schemas/plan";
import {
  AppFolderInspect,
  ProjectDeletion,
  ProjectRemovalStart,
  ProjectId,
  ProjectMutation,
  UNNAMED_PROJECT,
  type AppFolderIsolation,
  type ProjectRemovalBlocker,
  type ProjectView,
} from "@corbits-builder/schemas/project";
import { humanize } from "@corbits-builder/schemas/repository-import";
import { type } from "arktype";
import { mayChange, personOf, requireWorkspaceChange } from "../auth/auth.ts";
import {
  json,
  readJsonBody,
  refuse,
  Refused,
  type Router,
} from "../auth/router.ts";
import { createWorkspaceAccess } from "../core/access.ts";
import {
  openCore,
  type BuilderModuleState,
  type Core,
} from "../core/runtime.ts";
import type { Forwarder } from "../credentials/forward.ts";
import { deleteProjectData } from "../db/db.ts";
import { createSerialQueue } from "../db/serial-queue.ts";
import { env } from "../db/environment.ts";
import { rolesIn, type ProjectRecord, type Store } from "../db/store.ts";
import { askedScreens, projectRead, shownScreens } from "../plugins/screens.ts";
import { appFiles } from "@corbits-builder/isolation/preview-runner";
import type { Settings } from "../settings/settings.ts";
import { editFolder } from "./files.ts";
import { mountArtifactRoutes } from "./artifact-routes.ts";
import {
  ACCEPTANCE,
  appFile,
  atWork,
  deriveStatus,
  MANUAL,
  manualPictures,
  mountConversationRoutes,
  mountMaterialAndAnswerRoutes,
  projectStage,
  redactGrantUrls,
  type ConversationSnapshot,
  type Log,
  type RouteContext,
  type RouteHandler,
} from "./project-routes-helpers.ts";
import { CATALOG } from "../plugins/catalog.ts";
import {
  acceptsAppFolder,
  admitAppFolder,
  appFolderIfAvailable,
  appFolderOf,
  appFolderReading,
  holdsPersonsFiles,
  initRepository,
  inspectAppFolder,
  isolationOf,
  makeAppFolder,
  projectRoot,
  refuseFolder,
  renameAppFolder,
  shortPath,
} from "./app-folder.ts";
import { nameProject } from "./project-name.ts";
import { cardsFromLog, effectiveApprovalGates, planFor } from "./plan.ts";
import {
  artifactReader,
  findArtifact,
  projectDataFromModuleState,
  recordUnopened,
  wakingUnhandled,
  type ProjectData,
  type ProjectEvent,
  type Question,
  type Stamped,
} from "./project.ts";
import {
  actionOf,
  approvedValues,
  areShown,
  isRemoving,
  removalBlockers,
  removalCheck,
  removalInSession,
  removalOf,
  withdrawnValues,
  type RemovalProject,
} from "./removal.ts";
import { appFolderHeld, fileAppFolder } from "./session-files.ts";
import { projectValues, Session } from "./session.ts";
import { sessionStanding, Standings } from "./standings.ts";
import { documentsFiler, fileDocuments } from "./transfer.ts";
import { WORDING } from "./wording.ts";

const PROJECT_PREFIX = "/api/tenants/:tenantId/projects/:projectId";

const refuseChangedRemoval = (blockers: readonly ProjectRemovalBlocker[]) =>
  refuse(409, "removal_changed", WORDING.removalChanged, { blockers });

const MutateProjectBody = ProjectMutation.merge({
  "idempotencyKey?": ProjectId,
});
const PluginActionBody = type({ "input?": "unknown" });

function validateProjectId(projectId: string): string {
  const parsed = ProjectId(projectId);
  if (parsed instanceof type.errors)
    throw new Refused(400, "invalid_project_id", "Invalid project id.");
  return parsed;
}

function isReadOnlyFallbackCause(cause: unknown): boolean {
  return (
    cause instanceof Refused &&
    (cause.code === "project_archived" ||
      cause.code === "model_provider_missing" ||
      cause.code === "app_folder_unavailable")
  );
}

function requireAppFolders(): void {
  if (!acceptsAppFolder())
    throw new Refused(
      409,
      "unsupported_server",
      "This server doesn't take folders.",
    );
}

/** The projects of every workspace, each an open session while anyone looks at it. */
export class Projects {
  readonly standings = new Standings(
    () => this.store.state.projects,
    (record) => this.unopenedStanding(record),
  );
  private running = new Map<string, Promise<Session>>();
  private closing = new Map<string, Promise<void>>();
  private deleting = new Set<string>();
  // A start or a cancel of a project's removal under way, which the next one waits for.
  private readonly changingRemoval = new Map<string, Promise<unknown>>();
  // The projects whose removal is being checked, so two changes at once record one outcome.
  private readonly checkingRemoval = new Set<string>();
  private _core: Core | undefined;
  private stopped = false;
  private stopPromise: Promise<void> | undefined;
  // One folder admission at a time, each ending in its record, so two projects never take one folder.
  private readonly admitting = createSerialQueue();
  // Projects whose folder Builder made and nothing has opened yet: their first open alone puts the
  // saved app, which an imported project has, into the folder.
  private readonly restoring = new Set<string>();
  // Projects still being made: their folder's documents stay as they were until creation is done, so
  // one that fails changes none.
  private readonly creating = new Set<string>();
  // What files each open folder project's documents into its folder.
  private readonly filers = new Map<string, () => Promise<void>>();

  constructor(
    private readonly store: Store,
    private readonly settings: Settings,
    private readonly dataDirectory: string,
    private readonly forwarder: Forwarder,
  ) {}

  /** Returns the shared Core instance owned by this Projects manager. */
  core(): Core {
    if (this.stopped) {
      throw new Refused(503, "server_stopping", "The server is shutting down.");
    }
    this._core ??= openCore({
      ...(env.BUILDER_DB_PATH === ":memory:"
        ? { dbPath: ":memory:" }
        : { dataDirectory: this.dataDirectory }),
      access: createWorkspaceAccess({
        rolesFor: (tenantId, principalId) =>
          rolesIn(this.store.state, tenantId, principalId),
      }),
    });
    return this._core;
  }

  private record(tenantId: string, projectId: string): ProjectRecord {
    const validId = validateProjectId(projectId);
    const record = this.store.state.projects.find(
      (candidate) =>
        candidate.projectId === validId && candidate.tenantId === tenantId,
    );
    if (!record)
      throw new Refused(404, "project_not_found", WORDING.projectMissing);
    return record;
  }

  /** The person a session acts for when nobody who may change the project opened it. */
  private ownerOf(record: ProjectRecord): string | undefined {
    return (
      record.createdBy ??
      this.store.state.workspaces.find(
        (workspace) => workspace.id === record.tenantId,
      )?.ownerId
    );
  }

  private open(record: ProjectRecord, userId?: string): Promise<Session> {
    validateProjectId(record.projectId);
    if (this.stopped)
      throw new Refused(503, "server_stopping", "The server is shutting down.");
    if (this.deleting.has(record.projectId))
      throw new Refused(404, "project_not_found", WORDING.projectMissing);
    const already = this.running.get(record.projectId);
    if (already) return already;
    const isArchived = () => record.status === "archived";
    if (isArchived())
      throw new Refused(409, "project_archived", WORDING.archived);
    const ownerId = userId ?? this.ownerOf(record);
    const savedModel = (): Promise<Model | undefined> => {
      const profile = this.settings.profileFor(
        record.tenantId,
        ownerId,
        record.profile ?? undefined,
      );
      return profile
        ? this.settings.modelFor(record.tenantId, profile, ownerId)
        : Promise.resolve(undefined);
    };
    const holder: { current?: Promise<Session> } = {};
    const opening = (async () => {
      try {
        const pendingClose = this.closing.get(record.projectId);
        if (pendingClose) await pendingClose;
        if (this.stopped)
          throw new Refused(
            503,
            "server_stopping",
            "The server is shutting down.",
          );
        if (this.deleting.has(record.projectId))
          throw new Refused(404, "project_not_found", WORDING.projectMissing);
        if (isArchived())
          throw new Refused(409, "project_archived", WORDING.archived);
        let model: Model | undefined;
        try {
          model = await savedModel();
        } catch (cause) {
          if (cause instanceof Refused) throw cause;
          const message =
            cause instanceof Error && cause.message.trim() !== ""
              ? cause.message
              : WORDING.noModel;
          throw new Refused(409, "model_provider_missing", message);
        }
        if (!model)
          throw new Refused(409, "model_provider_missing", WORDING.noModel);
        if (this.stopped)
          throw new Refused(
            503,
            "server_stopping",
            "The server is shutting down.",
          );
        if (this.deleting.has(record.projectId))
          throw new Refused(404, "project_not_found", WORDING.projectMissing);
        if (isArchived())
          throw new Refused(409, "project_archived", WORDING.archived);
        const session = await Session.open(record.projectId, {
          dataDirectory: this.dataDirectory,
          model,
          savedModel,
          access: this.settings.pluginAccess(record.tenantId),
          tenantId: record.tenantId,
          ...(ownerId !== undefined ? { userId: ownerId } : {}),
          forwarder: this.forwarder,
          core: this.core(),
          projectName: () =>
            record.unnamed
              ? {
                  state: "unnamed",
                  set: async (title) => {
                    await this.retitle(record, title);
                    await this.store.save();
                  },
                }
              : { state: "named", title: record.title },
          ...(record.appFolder
            ? {
                appFolder: {
                  path: () => appFolderOf(this.dataDirectory, record),
                  isolation: () => isolationOf(record),
                },
                restoreApp: this.restoring.delete(record.projectId),
              }
            : {}),
        });
        if (this.stopped) {
          await session.close();
          throw new Refused(
            503,
            "server_stopping",
            "The server is shutting down.",
          );
        }
        if (this.deleting.has(record.projectId)) {
          await session.close();
          throw new Refused(404, "project_not_found", WORDING.projectMissing);
        }
        if (isArchived()) {
          await session.close();
          throw new Refused(409, "project_archived", WORDING.archived);
        }
        if (!this.creating.has(record.projectId))
          this.keepDocumentsFiled(record, session);
        this.standings.opened(record, session);
        this.keepRemovalChecked(session);
        return session;
      } catch (cause) {
        if (this.running.get(record.projectId) === holder.current)
          this.running.delete(record.projectId);
        throw cause;
      }
    })();
    holder.current = opening;
    this.running.set(record.projectId, opening);
    return opening;
  }

  /** Files a folder project's documents into its folder now and whenever they change. */
  private keepDocumentsFiled(record: ProjectRecord, session: Session) {
    if (!session.worksInPlace || session.isClosed) return;
    const file = documentsFiler(
      session.core,
      record,
      () => session.project.data,
      () => session.appFolder,
    );
    this.filers.set(record.projectId, file);
    session.project.subscribe((heard) => {
      if ("run" in heard && heard.run.type === "records.changed") void file();
    });
    void file();
  }

  /** Checks a started removal now and whenever the project's work or records change. */
  private keepRemovalChecked(session: Session) {
    session.project.subscribe((heard) => {
      if (
        "run" in heard &&
        (heard.run.type === "records.changed" ||
          heard.run.type === "plan.changed")
      )
        void this.checkRemoval(session);
    });
    void this.checkRemoval(session);
  }

  private async checkRemoval(session: Session) {
    const { id } = session.project;
    if (this.changingRemoval.has(id) || this.checkingRemoval.has(id)) return;
    this.checkingRemoval.add(id);
    try {
      for (
        let change = removalCheck(session);
        change !== undefined;
        change = removalCheck(session)
      )
        await session.project.record(change);
    } catch (cause) {
      process.stderr.write(
        `removal check of project ${id} failed: ${String(cause)}\n`,
      );
    } finally {
      this.checkingRemoval.delete(id);
    }
  }

  /** Starts or cancels a project's removal, one at a time, and checks where that leaves it. */
  private async changeRemoval(
    projectId: string,
    change: () => Promise<Response>,
  ): Promise<Response> {
    const before = this.changingRemoval.get(projectId);
    const changing = (async () => {
      await before?.catch(() => {});
      return change();
    })();
    this.changingRemoval.set(projectId, changing);
    try {
      return await changing;
    } finally {
      if (this.changingRemoval.get(projectId) === changing)
        this.changingRemoval.delete(projectId);
      const session = await this.activeSession(projectId);
      if (session) await this.checkRemoval(session);
    }
  }

  private async startRemoval(
    record: ProjectRecord,
    userId: string | undefined,
    approved: readonly string[],
  ): Promise<Response> {
    if (await this.isWorking(record))
      throw new Refused(409, "work_running", WORDING.workRunning);
    const now = await this.snapshotDataAndLog(record);
    if (isRemoving(now))
      throw new Refused(409, "removal_started", WORDING.removalStarted);
    const shown = this.blockersOf(record, now.data);
    if (!areShown(shown, approved)) return refuseChangedRemoval(shown);
    const wasArchived = record.status === "archived";
    record.status = "active";
    let refusal: Response | undefined;
    try {
      const session = await this.open(record, userId);
      if (userId !== undefined) session.setActingUser(userId);
      refusal = await this.approveRemoval(record, session, approved);
      if (refusal === undefined) {
        record.updatedAt = new Date().toISOString();
        await this.store.save();
        return json({ ok: true, projectId: record.projectId });
      }
    } catch (cause) {
      if (wasArchived) await this.archive(record);
      throw cause;
    }
    if (wasArchived) await this.archive(record);
    return refusal;
  }

  /** Records what the person approved and has the coordinator begin, unless it changed meanwhile. */
  private async approveRemoval(
    record: ProjectRecord,
    session: Session,
    approved: readonly string[],
  ): Promise<Response | undefined> {
    const { project } = session;
    const blockers = this.blockersOf(record, project.data);
    if (!areShown(blockers, approved)) return refuseChangedRemoval(blockers);
    const saves = approvedValues(
      session.catalog,
      project.data,
      this.settings.pluginSettings(record.tenantId),
      blockers,
    );
    if ("failed" in saves)
      return refuse(
        500,
        "removal_approval",
        WORDING.removalApproval(saves.failed),
      );
    const epoch = session.stopEpoch;
    await project.record({ type: "removal.started", blockers });
    if (Object.keys(saves.values).length > 0)
      await project.record({ type: "values.saved", values: saves.values });
    // The actions are what this work is about, so a plugin's own page shows them under way.
    const origins = blockers.flatMap((blocker) => actionOf(blocker) ?? []);
    await session.withHandoff(origins, () =>
      session.note(WORDING.removalNote, true, origins, epoch),
    );
    return undefined;
  }

  /** Ends a started removal and withdraws what approving it saved. Works without an open session. */
  private async cancelRemoval(record: ProjectRecord): Promise<Response> {
    const { projectId } = record;
    const session = await this.activeSession(projectId);
    if (session && isRemoving(removalInSession(session))) await session.stop();
    const now = await this.snapshotDataAndLog(record);
    if (now.data.removal !== undefined) {
      const values = withdrawnValues(
        now,
        this.settings.pluginSettings(record.tenantId),
      );
      const changes = [
        { type: "removal.cancelled" as const },
        ...(Object.keys(values).length > 0
          ? [{ type: "values.saved" as const, values }]
          : []),
      ];
      if (session)
        for (const change of changes) await session.project.record(change);
      else await recordUnopened(this.core(), projectId, changes);
    }
    return json({ ok: true, projectId });
  }

  private async archive(record: ProjectRecord) {
    record.status = "archived";
    await this.close(record.projectId);
  }

  private async close(projectId: string) {
    const open = this.running.get(projectId);
    this.running.delete(projectId);
    const priorClose = this.closing.get(projectId);
    const nextClose = (async () => {
      if (priorClose) await priorClose;
      if (open) {
        const session = await open.catch(() => undefined);
        if (session) {
          // Before the session closes, so the work it cuts off is not shown as done.
          this.standings.closed(projectId);
          await session.close();
        }
        await this.filers.get(projectId)?.();
        this.filers.delete(projectId);
      }
    })();
    this.closing.set(projectId, nextClose);
    try {
      await nextClose;
    } finally {
      if (this.closing.get(projectId) === nextClose)
        this.closing.delete(projectId);
    }
  }

  private async activeSession(projectId: string): Promise<Session | undefined> {
    const open = this.running.get(projectId);
    if (!open) return undefined;
    try {
      return await open;
    } catch (cause) {
      if (isReadOnlyFallbackCause(cause)) return undefined;
      throw cause;
    }
  }

  /** Sets how a folder project's coder runs, and stops one that runs as the person once it may not. */
  private async setIsolation(
    record: ProjectRecord,
    isolation: AppFolderIsolation,
  ): Promise<void> {
    requireAppFolders();
    if (record.appFolder === undefined)
      throw new Refused(
        409,
        "app_folder_missing",
        "This project doesn't work in a folder.",
      );
    const switchedOn =
      isolationOf(record) === "none" && isolation === "sandbox";
    record.appFolder.isolation = isolation;
    record.updatedAt = new Date().toISOString();
    // The commands stop without waiting for the disk.
    await Promise.all([
      this.store.save(),
      switchedOn ? this.stopAppWriter(record.projectId) : undefined,
    ]);
    // The mode is set even when the project fails to open.
    await this.announceChange(record.projectId);
  }

  private async stopAppWriter(projectId: string): Promise<void> {
    // A project that fails to open has no writer.
    const session = await this.running.get(projectId)?.catch(() => undefined);
    await session?.stopAppWriter();
  }

  private async tryOpenSession(
    record: ProjectRecord,
    request: Request,
  ): Promise<Session | undefined> {
    if (this.stopped)
      throw new Refused(503, "server_stopping", "The server is shutting down.");
    if (this.deleting.has(record.projectId))
      throw new Refused(404, "project_not_found", WORDING.projectMissing);
    const existing = await this.activeSession(record.projectId);
    if (existing) return existing;
    if (record.status === "archived") return undefined;
    const person = personOf(this.store, request);
    const canChange = this.mayChange(request, record.tenantId);
    try {
      const session = await this.open(
        record,
        canChange ? person?.id : undefined,
      );
      if (canChange && person) session.setActingUser(person.id);
      return session;
    } catch (cause) {
      if (isReadOnlyFallbackCause(cause)) return undefined;
      throw cause;
    }
  }

  private async log(record: ProjectRecord): Promise<Log> {
    const session = await this.activeSession(record.projectId);
    if (session) return session.project.history();
    const { log } = await this.core().readSnapshotByProject(record.projectId);
    return log;
  }

  private async snapshotDataAndLog(
    record: ProjectRecord,
  ): Promise<{ log: Log } & RemovalProject> {
    const session = await this.activeSession(record.projectId);
    if (session)
      return { log: session.project.history(), ...removalInSession(session) };
    const { state, log, openQuestions } =
      await this.core().readSnapshotByProject(record.projectId);
    return {
      log,
      catalog: CATALOG,
      data: projectDataFromModuleState(state),
      questions: openQuestions,
      open: false,
    };
  }

  private async runningAgents(record: ProjectRecord): Promise<number> {
    const session = await this.activeSession(record.projectId);
    return session ? session.working().length : 0;
  }

  /** Whether the coordinator or an agent works in the project now. */
  private async isWorking({ projectId }: ProjectRecord): Promise<boolean> {
    const session = await this.activeSession(projectId);
    return session !== undefined && !session.idle();
  }

  /** Where a project nobody has opened stands, from the same reading its page gets. */
  private async unopenedStanding(record: ProjectRecord) {
    const snapshot = await this.conversationSnapshot(record);
    const {
      data,
      planSteps,
      approvalGates,
      openQuestions: questions,
    } = snapshot;
    const current = deriveStatus(
      record.status === "active",
      snapshot.log,
      questions.length > 0,
      snapshot.runningRuns,
      snapshot.handoffWorking,
    );
    return sessionStanding(
      {
        data,
        questions,
        steps: planSteps,
        approvalGates,
      },
      // Nothing works without a session: the turn the server stopped in waits for the project to be opened.
      {
        ...current,
        status: current.status === "working" ? "idle" : current.status,
      },
    );
  }

  /** With no request, the approval settings are those of the person a session would act for. */
  private async conversationSnapshot(
    record: ProjectRecord,
    request?: Request,
  ): Promise<ConversationSnapshot & { openQuestions: readonly Question[] }> {
    const session = await this.activeSession(record.projectId);
    if (session) {
      return {
        record,
        log: session.project.history(),
        data: session.project.data,
        planSteps: session.planSteps(),
        approvalGates: session.facts().approvalGates,
        runningRuns: session.project.data.runs.filter(
          (run) => run.status === "running",
        ),
        handoffWorking: session.project.hasActiveHandoff(),
        openQuestions: session.project.openQuestions(),
      };
    }
    const { state, log, openQuestions } =
      await this.core().readSnapshotByProject(record.projectId);
    const data = projectDataFromModuleState(state);
    const userId = request
      ? personOf(this.store, request)?.id
      : this.ownerOf(record);
    const prefs = this.settings
      .pluginAccess(record.tenantId)
      .preferences(userId);
    const planSteps = planFor(
      CATALOG,
      data,
      cardsFromLog(CATALOG, log, record.status === "active"),
    );
    return {
      record,
      log,
      data,
      planSteps,
      approvalGates: effectiveApprovalGates(data, prefs),
      runningRuns: [],
      openQuestions,
    };
  }

  // A member reads the workspace's projects and changes none.
  private mayChange(request: Request, tenantId: string) {
    return mayChange(this.store, request, tenantId);
  }

  private async readableProject(record: ProjectRecord, request: Request) {
    const session = await this.tryOpenSession(record, request);
    const appFolder = appFolderIfAvailable(this.dataDirectory, record);
    if (session) return { session, appFolder, data: session.project.data };
    const { data } = await this.snapshotDataAndLog(record);
    return { session: undefined, appFolder, data };
  }

  /** Whether this person can save the app folder as an app version now. */
  private async snapshotState(
    record: ProjectRecord,
    session: Session | undefined,
    request: Request,
    tenantId: string,
  ): Promise<AppSnapshotState> {
    if (record.status === "archived" || !this.mayChange(request, tenantId))
      return { ready: false, code: "forbidden" };
    const appFolder = appFolderIfAvailable(this.dataDirectory, record);
    if (
      appFolder === undefined ||
      !holdsApp(
        (await appFiles(appFolder, appFolderReading(record))).map(
          ({ path }) => path,
        ),
      )
    )
      return { ready: false, code: "coder_run_not_found" };
    if (!session) return { ready: false, code: "app_workspace_unavailable" };
    return appFolderHeld(session)
      ? { ready: true, held: true }
      : { ready: true };
  }

  private async view(
    record: ProjectRecord,
    mayChange: boolean,
  ): Promise<ProjectView> {
    const folder = record.appFolder;
    const removal = removalOf(
      await this.snapshotDataAndLog(record),
      this.settings.pluginSettings(record.tenantId),
    );
    return {
      projectId: record.projectId,
      tenantId: record.tenantId,
      title: record.title,
      status: record.status,
      ...(record.versionOf ? { versionOf: record.versionOf } : {}),
      removal: mayChange ? removal : { ...removal, blockers: [], approved: [] },
      ...(folder
        ? {
            appFolder: {
              path: folder.path,
              shortPath: shortPath(folder.path),
              isolation: isolationOf(record),
              available:
                appFolderIfAvailable(this.dataDirectory, record) !== undefined,
            },
          }
        : {}),
    };
  }

  private blockersOf(
    record: ProjectRecord,
    data: ProjectData,
  ): ProjectRemovalBlocker[] {
    return removalBlockers(
      CATALOG,
      data,
      this.settings.pluginSettings(record.tenantId),
    );
  }

  private summary(record: ProjectRecord, log: Log, data: ProjectData) {
    return {
      projectId: record.projectId,
      tenantId: record.tenantId,
      title: record.title,
      status: record.status,
      stage: projectStage(record, data),
      shippedAt: record.shippedAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      lastActivityAt: log.at(-1)?.at ?? record.updatedAt,
    };
  }

  private readOnlyPlanView(
    record: ProjectRecord,
    data: ProjectData,
    log: Log,
  ): PlanView {
    const steps = planFor(
      CATALOG,
      data,
      cardsFromLog(CATALOG, log, record.status === "active"),
    );
    return {
      steps,
      updatedAt: data.plan?.updatedAt ?? null,
      screens: [],
      asked: [],
    };
  }

  private planView(session: Session, includePrivate: boolean): PlanView {
    const steps = session.planSteps();
    const pluginSettings = this.settings.pluginSettings(
      session.options.tenantId,
    );
    const read = projectRead(
      session,
      steps,
      pluginSettings,
      undefined,
      includePrivate,
    );
    return {
      steps,
      updatedAt: session.project.data.plan?.updatedAt ?? null,
      screens: shownScreens(session, read, pluginSettings),
      asked: askedScreens(session, read, pluginSettings),
    };
  }

  private routeContext(): RouteContext {
    const guarded =
      (handler: RouteHandler): RouteHandler =>
      async (request, params, url) => {
        try {
          return await handler(request, params, url);
        } catch (cause) {
          if (cause instanceof Refused)
            return refuse(cause.status, cause.code, cause.message);
          if (
            cause instanceof Error &&
            (cause.message.startsWith("question_not_open") ||
              cause.message.includes("refus") ||
              cause.message.includes("is not installed"))
          )
            return refuse(409, "answer_refused", cause.message);
          throw cause;
        }
      };
    const withRecord: RouteContext["withRecord"] = (handler) =>
      guarded((request, params, url) =>
        handler(
          this.record(params["tenantId"] ?? "", params["projectId"] ?? ""),
          request,
          url,
          params,
        ),
      );
    const withSession: RouteContext["withSession"] = (handler) =>
      withRecord(async (record, request, url, params) => {
        const person = personOf(this.store, request);
        const canChange = this.mayChange(request, record.tenantId);
        const session = await this.open(
          record,
          canChange ? person?.id : undefined,
        );
        if (canChange && person) session.setActingUser(person.id);
        try {
          return await handler(session, request, url, params);
        } catch (cause) {
          // A folder gone while nothing works leaves the project to open read-only next time; a
          // run that needed it fails on its own.
          if (
            cause instanceof Refused &&
            cause.code === "app_folder_unavailable" &&
            session.idle()
          )
            await this.close(record.projectId);
          throw cause;
        }
      });
    const changes =
      (handler: RouteHandler): RouteHandler =>
      async (request, params, url) => {
        requireWorkspaceChange(
          this.store,
          request,
          params["tenantId"] ?? "",
          "A member of this workspace can read its projects but not change them.",
        );
        return handler(request, params, url);
      };
    return {
      core: () => this.core(),
      appFolder: (record) => appFolderIfAvailable(this.dataDirectory, record),
      guarded,
      withRecord,
      withSession,
      changes,
      log: (record) => this.log(record),
      runningAgents: (record) => this.runningAgents(record),
      conversationSnapshot: (record, request) =>
        this.conversationSnapshot(record, request),
    };
  }

  private async mutateProject(
    request: Request,
    tenantId: string,
    projectId: string,
  ): Promise<Response> {
    const validProjectId = validateProjectId(projectId);
    const raw = await readJsonBody(request);
    const body = MutateProjectBody(raw);
    if (body instanceof type.errors)
      return refuse(400, "invalid_mutation", body.summary);
    if (body.command === "set_isolation") {
      await this.setIsolation(
        this.record(tenantId, validProjectId),
        body.payload.isolation,
      );
      return json({
        ok: true,
        mutationId: body.mutationId,
        projectId: validProjectId,
      });
    }
    const now = new Date().toISOString();
    const person = personOf(this.store, request);
    if (body.command === "rename_project") {
      await this.retitle(
        this.record(tenantId, validProjectId),
        body.payload.title,
      );
    } else {
      const asked =
        body.command === "create_project" ? body.payload : undefined;
      const chosen = asked?.appFolder;
      const refuseExisting = () => {
        if (
          this.store.state.projects.some(
            (record) => record.projectId === validProjectId,
          )
        )
          throw new Refused(
            409,
            "project_already_exists",
            "A project with this id exists.",
          );
      };
      refuseExisting();
      const profile = this.settings.profileFor(
        tenantId,
        person?.id,
        asked?.profile,
      );
      if (!profile)
        return refuse(409, "model_provider_missing", WORDING.noModel);
      const source =
        body.command === "version_project"
          ? this.record(tenantId, body.payload.sourceProjectId)
          : undefined;
      const prompt = (asked?.nameFrom ?? asked?.problemStatement)?.trim();
      const name =
        body.payload.title ??
        (await this.nameFor(
          tenantId,
          profile,
          person?.id,
          chosen?.path,
          prompt,
        ));
      // The same request may have come twice and been named meanwhile.
      refuseExisting();
      const title = name ?? UNNAMED_PROJECT;
      const created = (appFolder?: ProjectRecord["appFolder"]) => {
        const record: ProjectRecord = {
          projectId: validProjectId,
          tenantId,
          title,
          ...(name === undefined ? { unnamed: true } : {}),
          status: "active",
          shippedAt: null,
          profile,
          ...(person ? { createdBy: person.id } : {}),
          ...(source
            ? {
                versionOf: { projectId: source.projectId, title: source.title },
              }
            : {}),
          ...(appFolder ? { appFolder } : {}),
          createdAt: now,
          updatedAt: now,
        };
        this.creating.add(validProjectId);
        this.store.state.projects.push(record);
        return record;
      };
      const takeFolder = async () => {
        // The same request may have come twice and waited here.
        refuseExisting();
        const records = this.store.state.projects;
        if (chosen?.path !== undefined)
          return admitAppFolder(chosen.path, records, this.dataDirectory);
        const made = await makeAppFolder(
          this.settings.appFolders(tenantId, person?.id).root,
          name ?? prompt ?? title,
          records,
          this.dataDirectory,
        );
        if ("path" in made) {
          await initRepository(made.path);
          this.restoring.add(validProjectId);
        }
        return made;
      };
      const admitted =
        chosen || acceptsAppFolder()
          ? await this.admitting(async () => {
              const folder = await takeFolder();
              return "refused" in folder
                ? folder
                : created({
                    path: folder.path,
                    isolation:
                      chosen?.isolation ??
                      this.settings.appFolders(tenantId, person?.id).isolation,
                  });
            })
          : created();
      if ("refused" in admitted) return refuseFolder(admitted);
      const record = admitted;
      try {
        await this.finishCreation(
          record,
          person?.id,
          asked?.problemStatement?.trim(),
        );
      } catch (cause) {
        // A folder made for this project alone goes with it, so a retry gets the same name.
        const made = chosen?.path === undefined && record.appFolder?.path;
        if (made && !(await holdsPersonsFiles(made)))
          await rm(made, { recursive: true, force: true });
        throw cause;
      } finally {
        this.creating.delete(validProjectId);
      }
    }
    await this.store.save();
    return json({
      ok: true,
      mutationId: body.mutationId,
      projectId: validProjectId,
    });
  }

  private async retitle(record: ProjectRecord, title: string) {
    const first = record.unnamed === true;
    record.title = title;
    delete record.unnamed;
    record.updatedAt = new Date().toISOString();
    if (first) await this.renameFolder(record);
    void this.filers.get(record.projectId)?.();
    void this.announceChange(record.projectId);
  }

  /** Gives a project's folder its first name, while no agent works there and it holds no files of the person's. */
  private async renameFolder(record: ProjectRecord) {
    const { appFolder } = record;
    if (appFolder === undefined) return;
    const session = await this.activeSession(record.projectId);
    const renamed = await this.admitting(() =>
      renameAppFolder(
        appFolder,
        record.title,
        this.store.state.projects,
        this.dataDirectory,
        async () =>
          (await holdsPersonsFiles(appFolder.path)) ||
          session?.activeAppWriter() !== undefined,
      ),
    );
    if (renamed) await session?.followAppFolder();
  }

  private async announceChange(projectId: string) {
    const session = await this.running.get(projectId)?.catch(() => undefined);
    session?.project.live({ type: "project.changed" });
  }

  /** The name of a project created without a title, if one is found. */
  private async nameFor(
    tenantId: string,
    profile: string,
    userId: string | undefined,
    path: string | undefined,
    prompt: string | undefined,
  ): Promise<string | undefined> {
    if (path !== undefined) return humanize(basename(path));
    if (!prompt)
      throw new Refused(400, "invalid_mutation", "A project needs a title.");
    return nameProject(
      () => this.settings.modelFor(tenantId, profile, userId, "low"),
      prompt,
    );
  }

  /** Opens a project just recorded and sends its first message. One that fails leaves no record. */
  private async finishCreation(
    record: ProjectRecord,
    userId: string | undefined,
    firstMessage: string | undefined,
  ): Promise<void> {
    let session: Session;
    try {
      await this.store.save();
      session = await this.open(record, userId);
    } catch (cause) {
      this.restoring.delete(record.projectId);
      this.store.state.projects = this.store.state.projects.filter(
        (candidate) => candidate !== record,
      );
      await this.store.save().catch(() => {});
      throw cause;
    }
    try {
      // A folder that already holds an app is its first version, so the coordinator's first turn
      // sees that the app exists.
      if (record.appFolder) await fileAppFolder(session);
      if (firstMessage) await session.tell(deliveredText(firstMessage));
    } catch (cause) {
      await this.remove(record);
      throw cause;
    }
    // Another request may have closed and opened the project since.
    const current = await this.activeSession(record.projectId);
    if (current) this.keepDocumentsFiled(record, current);
  }

  private mountLifecycleRoutes(router: Router, ctx: RouteContext) {
    const P = PROJECT_PREFIX;
    router.get(
      "/api/tenants/:tenantId/projects",
      ctx.guarded(async (_request, { tenantId = "" }, url) => {
        const wanted = url.searchParams.get("status") ?? "active";
        const records = this.store.state.projects.filter(
          (record) =>
            record.tenantId === tenantId &&
            (wanted === "all" || record.status === wanted),
        );
        return json({
          projects: await Promise.all(
            records.map(async (record) => {
              const { log, ...project } = await this.snapshotDataAndLog(record);
              const summary = this.summary(record, log, project.data);
              if (project.data.removal === undefined) return summary;
              const { status, startedAt } = removalOf(
                project,
                this.settings.pluginSettings(record.tenantId),
              );
              return { ...summary, removal: { status, startedAt } };
            }),
          ),
        });
      }),
    );
    router.post(
      "/api/tenants/:tenantId/projects/app-folder",
      ctx.changes(
        ctx.guarded(async (request, { tenantId = "" }) => {
          requireAppFolders();
          const body = AppFolderInspect(await readJsonBody(request));
          if (body instanceof type.errors)
            return refuse(400, "invalid_inspection", body.summary);
          return json(
            await inspectAppFolder(
              body.path,
              this.settings.appFolders(
                tenantId,
                personOf(this.store, request)?.id,
              ),
              this.store.state.projects,
              tenantId,
              this.dataDirectory,
            ),
          );
        }),
      ),
    );
    router.get(
      P,
      ctx.withRecord(async (record, request) =>
        json(await this.view(record, this.mayChange(request, record.tenantId))),
      ),
    );
    router.post(
      `${P}/mutations`,
      ctx.changes(
        ctx.guarded((request, { tenantId = "", projectId = "" }) =>
          this.mutateProject(request, tenantId, projectId),
        ),
      ),
    );
    const lifecycle = (
      change: (record: ProjectRecord) => Promise<void>,
      receipt: (record: ProjectRecord) => object,
    ) =>
      ctx.changes(
        ctx.withRecord(async (record) => {
          await change(record);
          record.updatedAt = new Date().toISOString();
          await this.store.save();
          return json({
            ok: true,
            projectId: record.projectId,
            ...receipt(record),
          });
        }),
      );
    router.post(
      `${P}/archive`,
      lifecycle(
        async (record) => {
          if (
            this.changingRemoval.has(record.projectId) ||
            isRemoving(await this.snapshotDataAndLog(record))
          )
            throw new Refused(409, "removal_started", WORDING.removalStarted);
          await this.archive(record);
        },
        (record) => ({ status: record.status }),
      ),
    );
    router.post(
      `${P}/restore`,
      lifecycle(
        async (record) => {
          record.status = "active";
        },
        (record) => ({ status: record.status }),
      ),
    );
    router.post(
      `${P}/ship`,
      lifecycle(
        async (record) => {
          record.shippedAt = new Date().toISOString();
        },
        (record) => ({ shippedAt: record.shippedAt }),
      ),
    );
    router.post(
      `${P}/unship`,
      lifecycle(
        async (record) => {
          record.shippedAt = null;
        },
        (record) => ({ shippedAt: record.shippedAt }),
      ),
    );
    router.post(
      `${P}/removal`,
      ctx.changes(
        ctx.withRecord(async (record, request) => {
          const body = ProjectRemovalStart(await readJsonBody(request));
          if (body instanceof type.errors)
            return refuse(400, "invalid_removal", body.summary);
          const userId = personOf(this.store, request)?.id;
          return this.changeRemoval(record.projectId, () =>
            this.startRemoval(record, userId, body.approved),
          );
        }),
      ),
    );
    router.delete(
      `${P}/removal`,
      ctx.changes(
        ctx.withRecord((record) =>
          this.changeRemoval(record.projectId, () =>
            this.cancelRemoval(record),
          ),
        ),
      ),
    );
    router.delete(
      P,
      ctx.changes(
        ctx.withRecord(async (record, request) => {
          const body = ProjectDeletion(await readJsonBody(request));
          if (body instanceof type.errors)
            return refuse(400, "invalid_deletion", body.summary);
          if (await this.isWorking(record))
            throw new Refused(409, "work_running", WORDING.workRunning);
          if (body.removal !== undefined) {
            const { data } = await this.snapshotDataAndLog(record);
            if (body.removal !== data.removal?.startedAt)
              return refuseChangedRemoval(this.blockersOf(record, data));
          }
          if (this.stopped) {
            throw new Refused(
              503,
              "server_stopping",
              "The server is shutting down.",
            );
          }
          if (this.deleting.has(record.projectId)) {
            throw new Refused(404, "project_not_found", WORDING.projectMissing);
          }
          this.deleting.add(record.projectId);
          try {
            await this.close(record.projectId);
            const { data } = await this.snapshotDataAndLog(record);
            const blockers = this.blockersOf(record, data);
            if (blockers.some(({ key }) => !body.ignoredBlockers.includes(key)))
              return refuseChangedRemoval(blockers);
            await this.fileLastDocuments(record, data);
            await this.remove(record);
            return json({ ok: true, projectId: record.projectId });
          } finally {
            this.deleting.delete(record.projectId);
          }
        }),
      ),
    );
  }

  /**
   * Leaves a folder project's documents in its folder as they are now, so the folder can be imported
   * once the project is gone. A folder that is gone itself holds nothing up.
   */
  private async fileLastDocuments(record: ProjectRecord, data: ProjectData) {
    const folder =
      record.appFolder && appFolderIfAvailable(this.dataDirectory, record);
    if (folder === undefined) return;
    try {
      await fileDocuments(this.core(), record, data, () => folder);
    } catch (cause) {
      process.stderr.write(
        `Documents of ${record.projectId} were not written into its folder: ${String(cause)}\n`,
      );
      throw new Refused(
        409,
        "documents_not_written",
        "The project's documents could not be written into its folder, so nothing was deleted.",
      );
    }
  }

  /**
   * Removes a project: its session, Core runs, data and folder under the data directory, then its
   * record. A folder of the person's that it worked in stays.
   */
  private async remove(record: ProjectRecord) {
    await this.close(record.projectId);
    const { state } = await this.core().readSnapshotByProject(record.projectId);
    await this.deleteCoreRuns(record.projectId, state);
    await deleteProjectData(record.projectId);
    await rm(projectRoot(this.dataDirectory, record.projectId), {
      recursive: true,
      force: true,
    });
    this.store.state.projects = this.store.state.projects.filter(
      (candidate) =>
        !(
          candidate.projectId === record.projectId &&
          candidate.tenantId === record.tenantId
        ),
    );
    await this.store.save();
  }

  /** Removes persisted Core runs (logs and blobs in core.db) when a project is deleted. */
  private async deleteCoreRuns(projectId: string, state: BuilderModuleState) {
    const core = this.core();
    const runIds = new Set<string>();
    for (const [key, value] of Object.entries(state.values)) {
      if (
        (key === "core.coordinatorRunId" || key.startsWith("core.run.")) &&
        typeof value === "string" &&
        value !== ""
      ) {
        runIds.add(value);
      }
    }
    const labeled = await core.listRunsByProject(projectId);
    for (const runId of labeled) {
      if (runId !== "") runIds.add(runId);
    }
    for (const runId of runIds) {
      await core.deleteRun(runId);
    }
  }

  private mountAppRoutes(router: Router, ctx: RouteContext) {
    const P = PROJECT_PREFIX;
    router.get(
      `${P}/plan`,
      ctx.withRecord(async (record, request, _url, { tenantId = "" }) => {
        const session = await this.tryOpenSession(record, request);
        if (session)
          return json(
            this.planView(session, this.mayChange(request, tenantId)),
          );
        const { data, log } = await this.snapshotDataAndLog(record);
        return json(this.readOnlyPlanView(record, data, log));
      }),
    );
    router.get(
      `${P}/app`,
      ctx.withRecord(async (record, request) => {
        const session = await this.tryOpenSession(record, request);
        if (session) return json(await session.preview.state());
        return json({ state: "stopped" });
      }),
    );
    router.post(
      `${P}/app/keep-alive`,
      ctx.changes(
        ctx.withSession(async (session) =>
          json(await session.preview.keepAlive()),
        ),
      ),
    );
    router.get(
      `${P}/app/versions`,
      ctx.withRecord(async (record, request, _url, { tenantId = "" }) => {
        const { session, data } = await this.readableProject(record, request);
        const app = findArtifact(data, "app");
        const versions = app
          ? app.versions
              .toReversed()
              .map(({ version, filedAt }) => ({ version, createdAt: filedAt }))
          : [];
        return json({
          versions,
          snapshot: await this.snapshotState(
            record,
            session,
            request,
            tenantId,
          ),
        });
      }),
    );
    // Main's snapshot: the app folder as it stands, saved as the next app version unless unchanged,
    // so a download carries the current code.
    router.post(
      `${P}/app/snapshot`,
      ctx.changes(
        ctx.withSession(async (session) => {
          const filing = await fileAppFolder(session);
          const saved = session.project.artifact("app");
          const latest = saved?.versions.at(-1);
          if (filing.outcome === "held" && saved && latest)
            return json({
              artifact: {
                artifactId: saved.artifactId,
                kind: saved.kind,
                version: latest.version,
                sha256: latest.sha256,
              },
              filed: false,
              held: true,
            });
          if (filing.outcome !== "filed")
            return refuse(
              404,
              "coder_run_not_found",
              filing.outcome === "held"
                ? "The coder's work in the app folder is unfinished, and no version of it is saved yet."
                : "The app folder is empty, so there is nothing to save.",
            );
          const { artifactId, kind, version, sha256 } = filing.artifact;
          return json({
            artifact: { artifactId, kind, version, sha256 },
            filed: filing.changed,
          });
        }),
      ),
    );
    router.get(
      `${P}/acceptance`,
      ctx.withRecord(async (record, request) => {
        const { appFolder, data } = await this.readableProject(record, request);
        const read = artifactReader(this.core(), record.projectId);
        const markdown = await appFile(read, appFolder, data, ACCEPTANCE);
        if (!markdown) return json(null);
        return json({ markdown: new TextDecoder().decode(markdown) });
      }),
    );
    router.get(
      `${P}/manual`,
      ctx.withRecord(async (record, request) => {
        const { appFolder, data } = await this.readableProject(record, request);
        const read = artifactReader(this.core(), record.projectId);
        const bytes = await appFile(read, appFolder, data, MANUAL);
        let markdown =
          bytes !== undefined ? new TextDecoder().decode(bytes) : undefined;
        if (markdown === undefined) {
          const filed = findArtifact(data, "user_manual");
          const saved = filed && (await read(filed));
          if (saved && saved.content.trim() !== "") markdown = saved.content;
        }
        if (markdown === undefined) return json(null);
        return json({
          markdown,
          pictures: await manualPictures(read, appFolder, data, markdown),
        });
      }),
    );
  }

  private mountActivityAndPluginRoutes(router: Router, ctx: RouteContext) {
    const P = PROJECT_PREFIX;
    router.get(
      `${P}/activity`,
      ctx.withRecord(async (record, request) => {
        const session = await this.tryOpenSession(record, request);
        if (!session) return json({ agents: [] });
        const log = session.project.history();
        const agents = session.project.data.runs.filter(
          (each) => each.status === "running",
        );
        if (!atWork(session)) return json({ agents: [] });
        const since =
          wakingUnhandled(log)[0]?.at ??
          agents[0]?.startedAt ??
          new Date().toISOString();
        const own = log
          .filter(
            (
              event,
            ): event is Stamped<Extract<ProjectEvent, { type: "shell" }>> =>
              event.type === "shell" && event.at >= since,
          )
          .map((event) => ({
            name: event.command.split(/\s/)[0] ?? "shell",
            subject: redactGrantUrls(event.command).slice(0, 200),
            running: !log.some(
              (done) => done.type === "shell-done" && done.id === event.id,
            ),
            at: event.at,
          }));
        const theirs = agents.flatMap((run) =>
          run.lastActivity
            ? [
                {
                  name: "shell",
                  subject: redactGrantUrls(run.lastActivity),
                  running: true,
                  at: run.lastActivityAt ?? run.startedAt,
                },
              ]
            : [],
        );
        const tools = [...own, ...theirs]
          .sort((a, b) => a.at.localeCompare(b.at))
          .slice(-3);
        return json({
          agents: [{ runId: "coordinator", role: "coordinator", since, tools }],
        });
      }),
    );
    router.get(
      `${P}/values`,
      ctx.withRecord(async (record, request, url, { tenantId = "" }) => {
        const keys = (url.searchParams.get("keys") ?? "")
          .split(",")
          .filter((key) => key !== "");
        const { data } = await this.readableProject(record, request);
        return json({
          values: projectValues(
            data.values,
            keys,
            this.mayChange(request, tenantId),
          ),
        });
      }),
    );
    router.post(
      `${P}/plugins/:plugin/actions/:action`,
      ctx.changes(
        ctx.withSession(
          async (session, request, _url, { plugin = "", action = "" }) => {
            const intent = session.catalog.intents.find(
              (each) => each.plugin === plugin && each.action === action,
            );
            if (!intent)
              return refuse(404, "action_not_found", "No such action.");
            const epoch = session.stopEpoch;
            const halted = () =>
              session.isClosed ||
              session.isStopping ||
              session.stopEpoch !== epoch;
            const raw = await readJsonBody(request);
            const body = PluginActionBody(raw);
            if (body instanceof type.errors)
              return refuse(400, "invalid_input", body.summary);
            const checked = intent.validate(body.input ?? {});
            if (!checked.ok) return refuse(400, "invalid_input", checked.text);
            if (session.isStopping) await session.waitStopped();
            if (session.isClosed)
              return refuse(
                409,
                "session_closed",
                "The project session is closed.",
              );
            if (halted()) return json({ ok: true });
            const pluginSettings = this.settings.pluginSettings(
              session.options.tenantId,
            );
            const done = intent.definition.run(
              projectRead(session, session.planSteps(), pluginSettings, plugin),
              checked.input,
            );
            const wakes = intent.definition.wakes ?? true;
            const origins =
              done.note !== undefined && wakes
                ? [{ plugin, action }]
                : undefined;
            if (done.folder !== undefined) {
              const artifact = session.project.artifact(done.folder.of);
              const read =
                artifact && (await session.project.content(artifact));
              if (halted()) return json({ ok: true });
              const saved = read?.version.files;
              if (!artifact || !read || !saved)
                return refuse(
                  404,
                  "folder_not_found",
                  `${done.folder.of} is not a saved folder.`,
                );
              const files = await editFolder(
                session.core,
                session.project.id,
                saved,
                done.folder.edit,
              );
              if (halted()) return json({ ok: true });
              if (typeof files === "string")
                return refuse(409, "edit_refused", files);
              await session.project.file({
                kind: artifact.kind,
                title: artifact.title,
                content: read.content,
                files: { ...saved, ...files },
                artifactId: artifact.artifactId,
              });
              if (halted()) return json({ ok: true });
            }
            if (done.saves.length > 0) {
              await session.project.record({
                type: "values.saved",
                values: Object.fromEntries(
                  done.saves.map(({ name, value }) => [name, value]),
                ),
              });
              if (halted()) return json({ ok: true });
            }
            if (done.note !== undefined) {
              const note = done.note;
              await session.withHandoff(origins, () =>
                session.note(note, wakes, origins, epoch),
              );
            }
            return json({ ok: true });
          },
        ),
      ),
    );
    router.post(
      `${P}/runs/:runId/stop`,
      ctx.changes(
        ctx.withSession(async (session, _request, _url, { runId = "" }) => {
          if (runId === "coordinator") {
            await session.stop();
            await this.checkRemoval(session);
          } else await session.stopRun(runId, { notify: true });
          return json({ ok: true });
        }),
      ),
    );
  }

  mount(router: Router) {
    const ctx = this.routeContext();
    this.mountLifecycleRoutes(router, ctx);
    this.mountAppRoutes(router, ctx);
    this.mountActivityAndPluginRoutes(router, ctx);
    mountArtifactRoutes(router, PROJECT_PREFIX, ctx);
    mountConversationRoutes(router, PROJECT_PREFIX, ctx);
    mountMaterialAndAnswerRoutes(router, PROJECT_PREFIX, ctx);
  }

  stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    this.stopped = true;
    this.stopPromise = (async () => {
      try {
        const initiated = [...this.running.keys()].map((projectId) =>
          this.close(projectId),
        );
        await Promise.allSettled([...initiated, ...this.closing.values()]);
      } finally {
        const handle = this._core;
        if (handle) {
          try {
            await handle.close();
          } finally {
            this._core = undefined;
          }
        }
      }
    })();
    return this.stopPromise;
  }
}
