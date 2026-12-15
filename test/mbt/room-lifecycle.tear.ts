import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { spyOn } from "bun:test";
import * as aiModule from "../../packages/ai/src/index.ts";
import type { Model } from "../../packages/ai/src/index.ts";
import {
  ProjectConversation,
  type ConversationStatus,
  type PendingDocumentApproval,
} from "../../packages/schemas/src/conversation.ts";
import { Router } from "../../apps/server/src/auth/router.ts";
import { Forwarder } from "../../apps/server/src/credentials/forward.ts";
import * as dbModule from "../../apps/server/src/db/db.ts";
import type { ProjectRecord } from "../../apps/server/src/db/store.ts";
import { CATALOG } from "../../apps/server/src/plugins/catalog.ts";
import { mountArtifactRoutes } from "../../apps/server/src/projects/artifact-routes.ts";
import { readyPlanSteps } from "../../apps/server/src/projects/plan.ts";
import {
  atWork,
  conversationStatusOf,
  mountConversationRoutes,
  mountMaterialAndAnswerRoutes,
  pendingDocumentApproval,
  projectConversation,
  stepRunStatus,
  type RouteContext,
} from "../../apps/server/src/projects/project-routes-helpers.ts";
import {
  wakingUnhandled,
  type ProjectEvent,
  type Stamped,
} from "../../apps/server/src/projects/project.ts";
import { makeStubTarget } from "../../apps/server/src/projects/session-mbt-harness.ts";
import { Session } from "../../apps/server/src/projects/session.ts";
import {
  choiceOnGone,
  choiceOnTab,
  choiceOnWait,
  coverOf,
  NO_CHOICE,
  type Cover,
  type SpaceChoice,
  type SpaceScreen,
} from "../../apps/web/src/pages/workspace/room/overlay.ts";

const PROJECT_ID = "proj-mbt-lifecycle";
const TENANT_ID = "ws-mbt-lifecycle";
const PROJECT_PREFIX = "/api/tenants/:tenantId/projects/:projectId";
const BASE_URL = `http://localhost/api/tenants/${TENANT_ID}/projects/${PROJECT_ID}`;

const TEST_MODEL: Model = {
  provider: "openrouter",
  model: "test-model",
  baseURL: "http://127.0.0.1:1",
  key: "test-key",
};

const TEST_ACCESS = {
  hasCredential: async () => true,
  credential: async () => undefined,
  workStanding: async () => ({ admitted: true as const }),
  pluginSettings: () => ({}),
  preferences: () => ({}),
};

const OUTLINE_FIXTURE = {
  mostlyOn: "computer",
  sections: [
    { name: "Overview", pages: ["Home"] },
    { name: "Tasks", pages: ["Board"] },
  ],
  lists: [{ name: "Tasks", fields: ["Title", "Status"], compared: true }],
};

type OpenQuestionKind =
  | "none"
  | "prompt-custom"
  | "prompt-modal"
  | "screen-settling"
  | "screen-modal";

type TabName = "problem_brief" | "build_plan";

type RoomAction =
  | { readonly kind: "askPromptCustom" }
  | { readonly kind: "askPromptModal" }
  | { readonly kind: "askScreenSettling" }
  | { readonly kind: "askScreenModal" }
  | { readonly kind: "answerOpenQuestion" }
  | { readonly kind: "uploadMaterials" }
  | { readonly kind: "fileDocGated" }
  | { readonly kind: "fileDocUngated" }
  | {
      readonly kind: "approveDoc";
      readonly artifactId: string;
      readonly version: number;
    }
  | { readonly kind: "sendNonWakingNote" }
  | { readonly kind: "overlayTabClick"; readonly tab: TabName }
  | { readonly kind: "overlayStartComment" }
  | { readonly kind: "overlayHardRefresh" }
  | { readonly kind: "checkSseReplay" };

type DocRecord = {
  readonly artifactId: string;
  readonly kind: "build_plan" | "problem_brief";
  readonly latestVersion: number;
  readonly approvedVersion: number | null;
  readonly gated: boolean;
};

type LastActionReport = {
  readonly kind: RoomAction["kind"] | "init";
  readonly statusBefore: ConversationStatus;
  readonly openKindBefore: OpenQuestionKind;
  readonly openQuestionIdBefore: string | null;
  readonly wakeDelta: number;
  readonly materialsSettledId: string | null;
  readonly approvedKey: string | null;
  readonly wasAlreadyApproved: boolean;
  readonly tabClicked: TabName | null;
  readonly writingBefore: boolean;
  readonly sseReplayOk: boolean;
};

type RoomSnapshot = {
  readonly openQuestionIds: readonly string[];
  readonly conversationOpenQuestionIds: readonly string[];
  readonly openKind: OpenQuestionKind;
  readonly openQuestionId: string | null;
  readonly status: ConversationStatus;
  readonly conversationStatus: ConversationStatus;
  readonly stepStatus: string;
  readonly atWorkNow: boolean;
  readonly wakeCount: number;
  readonly docs: readonly DocRecord[];
  readonly hasUnapprovedGatedDoc: boolean;
  readonly hasUnapprovedUngatedDoc: boolean;
  readonly pendingApprovalDirect: PendingDocumentApproval | null;
  readonly pendingApprovalConversation: PendingDocumentApproval | null;
  readonly approvalWakeEntries: readonly (readonly [string, number])[];
  readonly overlay: {
    readonly projectOpen: boolean;
    readonly paneShown: string | null;
    readonly writingInProject: boolean;
    readonly hasSpace: boolean;
    readonly cover: Cover;
  };
  readonly last: LastActionReport;
};

type RoomApp = {
  session: Session;
  router: Router;
  record: ProjectRecord;
  forwarder: Forwarder;
  tempDir: string;
  cleanup: () => Promise<void>;
  wakeCount: number;
  nextQuestionTag: number;
  nextDocSeq: number;
  nextMaterialSeq: number;
  nextNoteSeq: number;
  openKind: OpenQuestionKind;
  openQuestionId: string | null;
  approvedKeys: Set<string>;
  approvalWakesByKey: Map<string, number>;
  projectOpen: boolean;
  paneShown: string | null;
  writingInProject: boolean;
  choice: SpaceChoice;
  activeSpace: SpaceScreen | null;
  last: LastActionReport;
};

function setupMemoryDb() {
  const blobs = new Map<string, Uint8Array>();
  const recordsByProject = new Map<
    string,
    Array<{ seq: number; at: string; change: unknown }>
  >();
  const eventsByProject = new Map<string, Array<Stamped<ProjectEvent>>>();
  const spies = [
    spyOn(dbModule, "writeBlob").mockImplementation(
      async (key: string, data: Uint8Array) => {
        blobs.set(key, new Uint8Array(data));
      },
    ),
    spyOn(dbModule, "readBlob").mockImplementation(async (key: string) => {
      const value = blobs.get(key);
      return value ? new Uint8Array(value) : undefined;
    }),
    spyOn(dbModule, "readRecords").mockImplementation(
      async (projectId: string) =>
        structuredClone(recordsByProject.get(projectId) ?? []),
    ),
    spyOn(dbModule, "appendRecord").mockImplementation(
      async (projectId: string, seq: number, change: unknown) => {
        const list = recordsByProject.get(projectId) ?? [];
        list.push({
          seq,
          at: new Date().toISOString(),
          change: structuredClone(change),
        });
        recordsByProject.set(projectId, list);
      },
    ),
    spyOn(dbModule, "readEvents").mockImplementation(
      async <T>(projectId: string) =>
        structuredClone(eventsByProject.get(projectId) ?? []) as T[],
    ),
    spyOn(dbModule, "appendEvent").mockImplementation(
      async (projectId: string, _seq: number, event: unknown) => {
        const list = eventsByProject.get(projectId) ?? [];
        list.push(structuredClone(event) as Stamped<ProjectEvent>);
        eventsByProject.set(projectId, list);
      },
    ),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

function makeRouter(session: Session, record: ProjectRecord): Router {
  const router = new Router();
  const ctx: RouteContext = {
    guarded: (handler) => handler,
    withRecord: (handler) => (request, params, url) =>
      handler(record, request, url, params),
    withSession: (handler) => (request, params, url) =>
      handler(session, request, url, params),
    changes: (handler) => handler,
    log: async () => session.project.history(),
    runningAgents: async () => session.working().length,
    conversationSnapshot: async () => ({
      record,
      log: session.project.history(),
      data: session.project.data,
      planSteps: session.planSteps(),
      asksApprovals: session.facts().asksApprovals,
      runningRuns: session.project.data.runs.filter(
        (run) => run.status === "running",
      ),
    }),
  };
  mountArtifactRoutes(router, PROJECT_PREFIX, ctx);
  mountConversationRoutes(router, PROJECT_PREFIX, ctx);
  mountMaterialAndAnswerRoutes(router, PROJECT_PREFIX, ctx);
  return router;
}

async function waitForCoordinatorIdle(session: Session): Promise<void> {
  if (wakingUnhandled(session.project.history()).length === 0) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      unsubscribe();
      resolve();
    }, 500);
    const unsubscribe = session.project.subscribe((heard) => {
      if (
        "run" in heard &&
        typeof heard.run === "object" &&
        heard.run !== null &&
        (heard.run as { type?: unknown }).type === "message.run.ended" &&
        wakingUnhandled(session.project.history()).length === 0
      ) {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
    });
    if (wakingUnhandled(session.project.history()).length === 0) {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    }
  });
}

function buildConversation(app: RoomApp): ProjectConversation {
  return ProjectConversation.assert(
    projectConversation({
      record: app.record,
      log: app.session.project.history(),
      data: app.session.project.data,
      planSteps: app.session.planSteps(),
      asksApprovals: app.session.facts().asksApprovals,
      runningRuns: app.session.project.data.runs.filter(
        (run) => run.status === "running",
      ),
    }),
  );
}

function answerPayloadFor(kind: OpenQuestionKind): Record<string, unknown> {
  if (kind === "screen-settling") {
    return {
      output: { path: "inspiration", ideas: "Clean minimalist look" },
    };
  }
  if (kind === "screen-modal") {
    return {
      output: { navigation: "sidebar", records: "table" },
    };
  }
  if (kind === "prompt-modal") {
    return { answers: { confirm: ["Approve"] } };
  }
  return { answers: { freeform: ["Option A"] } };
}

async function askQuestion(
  app: RoomApp,
  kind: Exclude<OpenQuestionKind, "none">,
): Promise<void> {
  app.nextQuestionTag += 1;
  const tag = String(app.nextQuestionTag);
  if (kind === "prompt-custom") {
    const asked = await app.session.project.ask({
      asked: {
        questions: [
          {
            id: "freeform",
            header: `Custom ${tag}`,
            question: `Custom prompt ${tag}?`,
            options: [{ label: "Option A", description: "Proceed" }],
            multiple: false,
            custom: true,
          },
        ],
      },
    });
    app.openKind = "prompt-custom";
    app.openQuestionId = asked.id;
    app.activeSpace = null;
    app.choice = choiceOnGone(app.choice);
    return;
  }
  if (kind === "prompt-modal") {
    const asked = await app.session.project.ask({
      asked: {
        questions: [
          {
            id: "confirm",
            header: `Confirm ${tag}`,
            question: `Approve modal ${tag}?`,
            options: [
              { label: "Approve", description: "Allow" },
              { label: "Deny", description: "Decline" },
            ],
            multiple: false,
            custom: false,
          },
        ],
      },
    });
    app.openKind = "prompt-modal";
    app.openQuestionId = asked.id;
    app.activeSpace = null;
    app.choice = choiceOnGone(app.choice);
    return;
  }
  const actionName =
    kind === "screen-settling" ? "design-application" : "decide-layout";
  const asked = await app.session.project.ask({
    asked: { plugin: "designer", action: actionName, input: {} },
  });
  app.openKind = kind;
  app.openQuestionId = asked.id;
  app.activeSpace = {
    key: `question:${asked.id}`,
    shows: null,
    opensOverProject: true,
  };
  app.choice = choiceOnWait(
    app.choice,
    { key: app.activeSpace.key, opensOverProject: true },
    { projectOpen: app.projectOpen, writing: app.writingInProject },
  );
}

async function runAnswerOpenQuestion(app: RoomApp): Promise<void> {
  if (app.openQuestionId === null) return;
  const response = await app.router.handle(
    new Request(`${BASE_URL}/answers`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        questionId: app.openQuestionId,
        answer: answerPayloadFor(app.openKind),
      }),
    }),
  );
  if (response?.status !== 200) {
    throw new Error(`POST /answers failed with ${String(response?.status)}`);
  }
  app.openKind = "none";
  app.openQuestionId = null;
  app.activeSpace = null;
  app.choice = choiceOnGone(app.choice);
  await waitForCoordinatorIdle(app.session);
}

async function runUploadMaterials(app: RoomApp): Promise<string | null> {
  app.nextMaterialSeq += 1;
  const seq = String(app.nextMaterialSeq);
  const form = new FormData();
  form.set("message", `Reference note ${seq}`);
  if (app.openQuestionId !== null) {
    form.set("settleQuestionId", app.openQuestionId);
  }
  form.append(
    "file",
    new File([`material-${seq}`], `ref-${seq}.txt`, { type: "text/plain" }),
  );
  const response = await app.router.handle(
    new Request(`${BASE_URL}/materials`, { method: "POST", body: form }),
  );
  if (response?.status !== 200) {
    throw new Error(`POST /materials failed with ${String(response?.status)}`);
  }
  const body = (await response.json()) as { settledQuestionId?: string };
  const settledId = body.settledQuestionId ?? null;
  if (settledId !== null && settledId === app.openQuestionId) {
    app.openKind = "none";
    app.openQuestionId = null;
    app.activeSpace = null;
    app.choice = choiceOnGone(app.choice);
  }
  await waitForCoordinatorIdle(app.session);
  return settledId;
}

async function runApproveDoc(
  app: RoomApp,
  artifactId: string,
  version: number,
  wakesBefore: number,
): Promise<{ key: string; wasAlreadyApproved: boolean }> {
  const key = `${artifactId}@${String(version)}`;
  const wasAlreadyApproved = app.approvedKeys.has(key);
  const response = await app.router.handle(
    new Request(`${BASE_URL}/artifacts/${artifactId}/approval`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version }),
    }),
  );
  if (response?.status !== 200) {
    throw new Error(`POST approval failed with ${String(response?.status)}`);
  }
  await waitForCoordinatorIdle(app.session);
  app.approvedKeys.add(key);
  const delta = app.wakeCount - wakesBefore;
  app.approvalWakesByKey.set(
    key,
    (app.approvalWakesByKey.get(key) ?? 0) + delta,
  );
  return { key, wasAlreadyApproved };
}

async function runCheckSseReplay(app: RoomApp): Promise<boolean> {
  const history = app.session.project.history();
  const cursor = history.length > 1 ? (history.at(-2)?.seq ?? 0) : 0;
  const controller = new AbortController();
  const response = await app.router.handle(
    new Request(`${BASE_URL}/stream`, {
      headers: { "last-event-id": String(cursor) },
      signal: controller.signal,
    }),
  );
  if (response?.status !== 200 || response.body === null) {
    controller.abort();
    return false;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    const chunk = await reader.read();
    if (!chunk.done && chunk.value !== undefined) {
      text += decoder.decode(chunk.value);
    }
  } finally {
    controller.abort();
    reader.releaseLock();
  }
  return text.includes("event: status");
}

function runOverlayAction(
  app: RoomApp,
  action:
    | { readonly kind: "overlayTabClick"; readonly tab: TabName }
    | { readonly kind: "overlayStartComment" }
    | { readonly kind: "overlayHardRefresh" },
): TabName | null {
  if (action.kind === "overlayTabClick") {
    app.projectOpen = true;
    app.paneShown = action.tab;
    app.writingInProject = false;
    if (app.activeSpace !== null) {
      app.choice = choiceOnTab(app.choice, app.activeSpace, action.tab);
    }
    return action.tab;
  }
  if (action.kind === "overlayStartComment") {
    const tab = app.paneShown ?? "problem_brief";
    app.projectOpen = true;
    app.paneShown = tab;
    if (app.activeSpace !== null) {
      app.choice = choiceOnTab(app.choice, app.activeSpace, tab);
    }
    app.writingInProject = true;
    return null;
  }
  app.projectOpen = false;
  app.paneShown = null;
  app.writingInProject = false;
  app.choice = NO_CHOICE;
  return null;
}

const roomHost = host<RoomApp, RoomAction, { ok: true }, RoomSnapshot>({
  async open() {
    const restoreDb = setupMemoryDb();
    let wakeCount = 0;
    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockResolvedValue({
      target: makeStubTarget(),
      close: async () => {},
    });
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation(() => ({
      complete: async () => {
        wakeCount += 1;
        return {
          ok: true as const,
          output: {
            turn: {
              role: "assistant" as const,
              at: new Date().toISOString(),
              content: [{ type: "text" as const, text: "Acknowledged." }],
            },
            stopReason: "end" as const,
            usage: {
              input: 10,
              output: 5,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        };
      },
    }));
    const forwarder = new Forwarder({
      resolve: async () => undefined,
    } as never);
    const tempDir = await mkdtemp(join(tmpdir(), "builder-mbt-room-"));
    const record: ProjectRecord = {
      projectId: PROJECT_ID,
      tenantId: TENANT_ID,
      title: "Room Lifecycle MBT",
      status: "active",
      shippedAt: null,
      profile: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const session = await Session.open(record.projectId, {
      dataDirectory: tempDir,
      model: TEST_MODEL,
      access: TEST_ACCESS,
      tenantId: record.tenantId,
      forwarder,
      coreDbPath: ":memory:",
    });

    // Adopt build-web-app plan so build_plan is gated while problem_brief is ungated.
    let stepIndex = 0;
    const steps = readyPlanSteps(
      CATALOG,
      "build-web-app",
      () => `step-${String(++stepIndex)}`,
    );
    if (!steps) throw new Error("build-web-app plan missing from catalog");
    await session.project.record({
      type: "plan.saved",
      plan: { steps, updatedAt: new Date().toISOString() },
    });
    await session.project.record({
      type: "values.saved",
      values: { "requirements.outline": OUTLINE_FIXTURE },
    });

    const router = makeRouter(session, record);
    const app: RoomApp = {
      session,
      router,
      record,
      forwarder,
      tempDir,
      get wakeCount() {
        return wakeCount;
      },
      set wakeCount(value: number) {
        wakeCount = value;
      },
      nextQuestionTag: 0,
      nextDocSeq: 0,
      nextMaterialSeq: 0,
      nextNoteSeq: 0,
      openKind: "none",
      openQuestionId: null,
      approvedKeys: new Set(),
      approvalWakesByKey: new Map(),
      projectOpen: false,
      paneShown: null,
      writingInProject: false,
      choice: NO_CHOICE,
      activeSpace: null,
      last: {
        kind: "init",
        statusBefore: "idle",
        openKindBefore: "none",
        openQuestionIdBefore: null,
        wakeDelta: 0,
        materialsSettledId: null,
        approvedKey: null,
        wasAlreadyApproved: false,
        tabClicked: null,
        writingBefore: false,
        sseReplayOk: true,
      },
      cleanup: async () => {
        await session.close();
        forwarder.stop();
        inferenceSpy.mockRestore();
        sandboxSpy.mockRestore();
        restoreDb();
        await rm(tempDir, { recursive: true, force: true });
      },
    };
    return app;
  },

  async act(app, action) {
    const statusBefore = conversationStatusOf(app.session);
    const openKindBefore = app.openKind;
    const openQuestionIdBefore = app.openQuestionId;
    const wakesBefore = app.wakeCount;
    const writingBefore = app.writingInProject;
    let materialsSettledId: string | null = null;
    let approvedKey: string | null = null;
    let wasAlreadyApproved = false;
    let tabClicked: TabName | null = null;
    let sseReplayOk = true;

    switch (action.kind) {
      case "askPromptCustom":
        await askQuestion(app, "prompt-custom");
        break;
      case "askPromptModal":
        await askQuestion(app, "prompt-modal");
        break;
      case "askScreenSettling":
        await askQuestion(app, "screen-settling");
        break;
      case "askScreenModal":
        await askQuestion(app, "screen-modal");
        break;
      case "answerOpenQuestion":
        await runAnswerOpenQuestion(app);
        break;
      case "uploadMaterials":
        materialsSettledId = await runUploadMaterials(app);
        break;
      case "fileDocGated":
        app.nextDocSeq += 1;
        await app.session.project.file({
          kind: "build_plan",
          title: "Build Plan",
          content: `# Build Plan v${String(app.nextDocSeq)}\nPlan body.`,
        });
        break;
      case "fileDocUngated":
        app.nextDocSeq += 1;
        await app.session.project.file({
          kind: "problem_brief",
          title: "Problem Brief",
          content: `# Problem Brief v${String(app.nextDocSeq)}\nBrief body.`,
        });
        break;
      case "approveDoc": {
        const result = await runApproveDoc(
          app,
          action.artifactId,
          action.version,
          wakesBefore,
        );
        approvedKey = result.key;
        wasAlreadyApproved = result.wasAlreadyApproved;
        break;
      }
      case "sendNonWakingNote":
        app.nextNoteSeq += 1;
        await app.session.note(
          `Passive note ${String(app.nextNoteSeq)}.`,
          false,
        );
        await new Promise((resolve) => setTimeout(resolve, 2));
        break;
      case "overlayTabClick":
      case "overlayStartComment":
      case "overlayHardRefresh":
        tabClicked = runOverlayAction(app, action);
        break;
      case "checkSseReplay":
        sseReplayOk = await runCheckSseReplay(app);
        break;
    }

    app.last = {
      kind: action.kind,
      statusBefore,
      openKindBefore,
      openQuestionIdBefore,
      wakeDelta: app.wakeCount - wakesBefore,
      materialsSettledId,
      approvedKey,
      wasAlreadyApproved,
      tabClicked,
      writingBefore,
      sseReplayOk,
    };
    return { ok: true };
  },

  observe(app) {
    const conversation = buildConversation(app);
    const pendingDirect = pendingDocumentApproval(
      app.session.project.data,
      app.session.planSteps(),
      app.session.facts().asksApprovals,
    );
    const docs: DocRecord[] = app.session.project.data.artifacts.flatMap(
      (artifact) => {
        if (
          artifact.kind !== "build_plan" &&
          artifact.kind !== "problem_brief"
        ) {
          return [];
        }
        const latest = artifact.versions.at(-1);
        if (!latest) return [];
        return [
          {
            artifactId: artifact.artifactId,
            kind: artifact.kind,
            latestVersion: latest.version,
            approvedVersion: artifact.approvedVersion ?? null,
            gated: artifact.kind === "build_plan",
          },
        ];
      },
    );
    const hasUnapprovedGatedDoc = docs.some(
      (doc) => doc.gated && doc.approvedVersion !== doc.latestVersion,
    );
    const hasUnapprovedUngatedDoc = docs.some(
      (doc) => !doc.gated && doc.approvedVersion !== doc.latestVersion,
    );
    const cover = coverOf({
      projectOpen: app.projectOpen,
      space: app.activeSpace,
      choice: app.choice,
      paneShown: app.paneShown,
    });
    return {
      openQuestionIds: app.session.project.openQuestions().map((q) => q.id),
      conversationOpenQuestionIds: conversation.questions
        .filter((q) => q.status === "open")
        .map((q) => q.questionId),
      openKind: app.openKind,
      openQuestionId: app.openQuestionId,
      status: conversationStatusOf(app.session),
      conversationStatus: conversation.status,
      stepStatus: stepRunStatus(
        app.record,
        app.session.project.history(),
        app.session.working().length,
      ).status,
      atWorkNow: atWork(app.session),
      wakeCount: app.wakeCount,
      docs,
      hasUnapprovedGatedDoc,
      hasUnapprovedUngatedDoc,
      pendingApprovalDirect: pendingDirect,
      pendingApprovalConversation: conversation.pendingDocumentApproval,
      approvalWakeEntries: [...app.approvalWakesByKey.entries()],
      overlay: {
        projectOpen: app.projectOpen,
        paneShown: app.paneShown,
        writingInProject: app.writingInProject,
        hasSpace: app.activeSpace !== null,
        cover,
      },
      last: app.last,
    };
  },

  async close(app) {
    await app.cleanup();
  },
});

function checkQuestionAndMaterialsInvariants(snap: RoomSnapshot): void {
  assert(
    snap.openQuestionIds.length <= 1,
    "at-most-one-open-question",
    `Expected <= 1 open question, got ${String(snap.openQuestionIds.length)}`,
  );
  assert(
    snap.conversationOpenQuestionIds.length <= 1,
    "at-most-one-conversation-open-question",
    `Expected <= 1 open question in projectConversation, got ${String(snap.conversationOpenQuestionIds.length)}`,
  );
  assert(
    snap.openQuestionIds.join(",") ===
      snap.conversationOpenQuestionIds.join(","),
    "open-questions-match-conversation",
    `Project openQuestions [${snap.openQuestionIds.join(",")}] != conversation [${snap.conversationOpenQuestionIds.join(",")}]`,
  );

  if (snap.last.kind !== "uploadMaterials") return;
  const prevKind = snap.last.openKindBefore;
  const prevId = snap.last.openQuestionIdBefore;
  if (prevKind === "prompt-modal" || prevKind === "screen-modal") {
    assert(
      snap.last.materialsSettledId === null,
      "materials-never-settles-modal",
      `POST /materials must never settle ${prevKind}, but settled ${String(snap.last.materialsSettledId)}`,
    );
    assert(
      prevId !== null && snap.openQuestionIds.includes(prevId),
      "modal-stays-open-after-materials",
      `${prevKind} (${String(prevId)}) must remain open after POST /materials`,
    );
    return;
  }
  if (prevKind === "prompt-custom" || prevKind === "screen-settling") {
    assert(
      snap.last.materialsSettledId === prevId,
      "materials-settles-eligible-picker",
      `POST /materials must settle ${prevKind} (${String(prevId)}), got ${String(snap.last.materialsSettledId)}`,
    );
    assert(
      snap.openQuestionIds.length === 0,
      "eligible-picker-closed-after-materials",
      `Expected 0 open questions after settling ${prevKind}, got ${String(snap.openQuestionIds.length)}`,
    );
  }
}

function checkApprovalAndNoteInvariants(snap: RoomSnapshot): void {
  assert(
    JSON.stringify(snap.pendingApprovalDirect) ===
      JSON.stringify(snap.pendingApprovalConversation),
    "pending-approval-matches-conversation",
    "Direct pendingDocumentApproval and projectConversation.pendingDocumentApproval diverged",
  );

  if (snap.hasUnapprovedGatedDoc && snap.hasUnapprovedUngatedDoc) {
    assert(
      snap.pendingApprovalDirect !== null &&
        snap.pendingApprovalDirect.gated === true,
      "gated-doc-precedence-over-ungated",
      `When both gated and ungated unapproved docs exist, pendingDocumentApproval must be gated:true, got ${JSON.stringify(snap.pendingApprovalDirect)}`,
    );
  }

  for (const [key, wakes] of snap.approvalWakeEntries) {
    assert(
      wakes <= 1,
      "approval-single-wake-per-version",
      `Approval for ${key} woke coordinator ${String(wakes)} times (must be <= 1)`,
    );
  }
  if (snap.last.kind === "approveDoc" && snap.last.wasAlreadyApproved) {
    assert(
      snap.last.wakeDelta === 0,
      "duplicate-approval-zero-wake",
      `Duplicate approval for ${String(snap.last.approvedKey)} woke coordinator ${String(snap.last.wakeDelta)} times`,
    );
  }

  if (snap.last.kind === "sendNonWakingNote") {
    assert(
      snap.last.wakeDelta === 0,
      "non-waking-note-zero-wake",
      `Non-waking note woke coordinator ${String(snap.last.wakeDelta)} times`,
    );
    if (snap.last.statusBefore === "idle") {
      assert(
        snap.status === "idle" &&
          snap.conversationStatus === "idle" &&
          !snap.atWorkNow,
        "non-waking-note-preserves-idle",
        `Non-waking note flipped idle project to status=${snap.status}, conversation=${snap.conversationStatus}, atWork=${String(snap.atWorkNow)}`,
      );
    }
  }
}

function checkOverlayAndSseInvariants(snap: RoomSnapshot): void {
  assert(
    snap.last.sseReplayOk,
    "sse-replay-flushes-status",
    "GET /stream failed to flush initial status event",
  );

  if (snap.last.kind === "overlayTabClick") {
    assert(
      snap.overlay.cover.kind === "project",
      "tab-click-reveals-document-under-waiting-screen",
      `Clicking tab ${String(snap.last.tabClicked)} left cover as ${JSON.stringify(snap.overlay.cover)}`,
    );
  }

  if (
    (snap.last.kind === "askScreenSettling" ||
      snap.last.kind === "askScreenModal") &&
    snap.last.writingBefore &&
    snap.overlay.projectOpen
  ) {
    assert(
      snap.overlay.cover.kind === "project",
      "active-comment-draft-never-covered",
      `Arriving screen ${snap.last.kind} covered active comment draft: ${JSON.stringify(snap.overlay.cover)}`,
    );
  }

  if (snap.last.kind === "overlayHardRefresh" && snap.overlay.hasSpace) {
    assert(
      snap.overlay.cover.kind === "space" && snap.overlay.cover.over === "chat",
      "hard-refresh-restores-open-screen-gate",
      `Hard refresh with open screen gate gave cover ${JSON.stringify(snap.overlay.cover)}`,
    );
  }

  assert(
    snap.status === snap.conversationStatus,
    "live-status-matches-conversation",
    `Live status ${snap.status} != projectConversation status ${snap.conversationStatus}`,
  );
}

export default test({
  id: "room-lifecycle",
  hosts: { room: roomHost },

  choices(w) {
    const snap = w.snapshots.room;
    const out: Choice<RoomAction>[] = [
      choice({ kind: "askPromptCustom" }, 3),
      choice({ kind: "askPromptModal" }, 3),
      choice({ kind: "askScreenSettling" }, 4),
      choice({ kind: "askScreenModal" }, 4),
      choice({ kind: "uploadMaterials" }, 5),
      choice({ kind: "fileDocGated" }, 3),
      choice({ kind: "fileDocUngated" }, 3),
      choice({ kind: "sendNonWakingNote" }, 4),
      choice({ kind: "overlayTabClick", tab: "problem_brief" }, 3),
      choice({ kind: "overlayTabClick", tab: "build_plan" }, 3),
      choice({ kind: "overlayStartComment" }, 3),
      choice({ kind: "overlayHardRefresh" }, 3),
      choice({ kind: "checkSseReplay" }, 2),
    ];

    if (snap.openQuestionId !== null) {
      out.push(choice({ kind: "answerOpenQuestion" }, 5));
    }

    for (const doc of snap.docs) {
      out.push(
        choice(
          {
            kind: "approveDoc",
            artifactId: doc.artifactId,
            version: doc.latestVersion,
          },
          4,
        ),
      );
      if (doc.approvedVersion !== null) {
        out.push(
          choice(
            {
              kind: "approveDoc",
              artifactId: doc.artifactId,
              version: doc.approvedVersion,
            },
            4,
          ),
        );
      }
    }

    return out;
  },

  act(w, action) {
    w.hosts.room.send(action);
  },

  check(w) {
    const snap = w.snapshots.room;
    checkQuestionAndMaterialsInvariants(snap);
    checkApprovalAndNoteInvariants(snap);
    checkOverlayAndSseInvariants(snap);
  },
});
