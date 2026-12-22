import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as aiModule from "@corbits-builder/ai";
import type { Model } from "@corbits-builder/ai";
import type { HostTool } from "@corbits-builder/isolation/tools";
import { MaterialReceipt } from "@corbits-builder/schemas/artifact";
import {
  ProjectConversation,
  type GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import { type } from "arktype";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as authModule from "../auth/auth.ts";
import { Router } from "../auth/router.ts";
import { questionCommand } from "../coordinator/command-handlers.ts";
import { Forwarder } from "../credentials/forward.ts";
import { ChatGptKeys } from "../credentials/logins.ts";
import { PluginCredentials } from "../credentials/plugin-credentials.ts";
import { stamp, Vault } from "../credentials/vault.ts";
import * as dbModule from "../db/db.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { Settings } from "../settings/settings.ts";
import { mountArtifactRoutes } from "./artifact-routes.ts";
import { saveCommand } from "./session-files.ts";
import { pendingDocumentApproval, readyPlanSteps } from "./plan.ts";
import {
  approvalDocumentSummary,
  atWork,
  conversationStatusOf,
  mountConversationRoutes,
  mountMaterialAndAnswerRoutes,
  type RouteContext,
} from "./project-routes-helpers.ts";
import { StaleDocumentVersionError, wakingUnhandled } from "./project.ts";
import { Projects } from "./projects.ts";
import { makeStubTarget } from "./session-mbt-harness.ts";
import { Session } from "./session.ts";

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

const PROJECT_PREFIX = "/api/tenants/:tenantId/projects/:projectId";

function makeRouter(session: Session, record: ProjectRecord): Router {
  const router = new Router();
  const ctx: RouteContext = {
    core: () => session.core,
    appFolder: () => session.appFolder,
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
      approvalGates: session.facts().approvalGates,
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

function waitForRunEnd(session: Session): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe = session.project.subscribe((heard) => {
      if ("run" in heard && heard.run.type === "message.run.ended") {
        unsubscribe();
        resolve();
      }
    });
  });
}

describe("Core-backed project routes and conversation cutover", () => {
  let sandboxSpy: ReturnType<typeof spyOn>;
  let inferenceSpy: ReturnType<typeof spyOn>;
  let forwarder: Forwarder;
  let tempDir: string;
  let session: Session;
  let record: ProjectRecord;
  let router: Router;
  let inferenceCalls: string[];

  beforeEach(async () => {
    inferenceCalls = [];
    sandboxSpy = spyOn(Session.prototype, "sandbox").mockResolvedValue({
      target: makeStubTarget(),
      close: async () => {},
    });
    inferenceSpy = spyOn(aiModule, "createModelInference").mockImplementation(
      (_model, options) => ({
        complete: async (input, context) => {
          const last = input.turns.at(-1);
          const text = JSON.stringify(last?.content ?? "");
          inferenceCalls.push(text);
          options?.onDelta?.({ type: "text", text: "Acknowledged." }, context);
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
      }),
    );
    forwarder = new Forwarder({ resolve: async () => undefined } as never);
    tempDir = await mkdtemp(join(tmpdir(), "builder-cutover-"));
    record = {
      projectId: "proj-cutover",
      tenantId: "ws-cutover",
      title: "Cutover Test",
      status: "active",
      shippedAt: null,
      profile: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    session = await Session.open(record.projectId, {
      projectName: () => ({ state: "named", title: "Test" }),
      dataDirectory: tempDir,
      model: TEST_MODEL,
      access: TEST_ACCESS,
      tenantId: record.tenantId,
      forwarder,
      coreDbPath: ":memory:",
    });
    router = makeRouter(session, record);
  });

  afterEach(async () => {
    await session?.close();
    forwarder?.stop();
    inferenceSpy.mockRestore();
    sandboxSpy.mockRestore();
    await rm(tempDir, { recursive: true, force: true });
  });

  test("withdraws older open question before opening a new one and validates malformed questions", async () => {
    const first = await session.project.ask({
      asked: {
        questions: [
          {
            id: "q1",
            header: "First",
            question: "First question?",
            options: [{ label: "A", description: "Option A" }],
            multiple: false,
            custom: true,
          },
        ],
      },
    });
    expect(session.project.openQuestions().map((q) => q.id)).toEqual([
      first.id,
    ]);

    const second = await session.project.ask({
      asked: {
        questions: [
          {
            id: "q1",
            header: "Second",
            question: "Second question?",
            options: [{ label: "B", description: "Option B" }],
            multiple: false,
            custom: true,
          },
        ],
      },
    });
    expect(session.project.openQuestions().map((q) => q.id)).toEqual([
      second.id,
    ]);

    const bad = await questionCommand(session, {
      questions: [
        {
          question: "Duplicate labels",
          header: "Bad",
          options: [
            { label: "Same", description: "One" },
            { label: "Same", description: "Two" },
          ],
        },
      ],
    });
    expect(bad.isError).toBe(true);
    expect(session.project.openQuestions().map((q) => q.id)).toEqual([
      second.id,
    ]);
  });

  test("non-waking notes stay idle and are delivered on the next waking turn", async () => {
    await session.note("Designer tweak applied.", false);
    expect(wakingUnhandled(session.project.history())).toHaveLength(0);
    expect(atWork(session)).toBe(false);
    expect(conversationStatusOf(session)).toBe("idle");
    expect(inferenceCalls).toHaveLength(0);

    const done = waitForRunEnd(session);
    const res = await router.handle(
      new Request(
        "http://localhost/api/tenants/ws-cutover/projects/proj-cutover/messages",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ content: "Now build the page" }),
        },
      ),
    );
    expect(res?.status).toBe(202);
    await done;
    expect(inferenceCalls.length).toBe(1);
    expect(inferenceCalls[0]).toContain("Designer tweak applied.");
    expect(inferenceCalls[0]).toContain("Now build the page");
    expect(conversationStatusOf(session)).toBe("idle");
  });

  test("requirements save without a brief and retain their step sequence across plan saves", async () => {
    let seq = 0;
    const steps = readyPlanSteps(
      CATALOG,
      "build-web-app",
      () => `s-${String(++seq)}`,
    );
    if (!steps) throw new Error("Missing plan");
    const plan = { steps, updatedAt: new Date().toISOString() };
    const { project, coordinatorWorkspace } = session;
    await project.record({ type: "plan.saved", plan });
    const added = project.data.stepAddedSeq;
    expect(added?.["s-2"]).toBeNumber();
    const path = join(coordinatorWorkspace, "requirements.md");
    await Bun.write(path, "# Requirements");
    const result = await saveCommand(
      session,
      { operation: "save", path, kind: "product_requirements" },
      coordinatorWorkspace,
    );
    expect(result.isError).toBeUndefined();
    await project.record({ type: "plan.saved", plan });
    expect(project.data.stepAddedSeq).toEqual(added);
    const requirements = project.artifact("product_requirements");
    expect(requirements?.filedSeq).toBeGreaterThan(added?.["s-2"] ?? 0);
  });

  test("a replacement target with the same step ID requires a new file", async () => {
    const { project } = session;
    const step = {
      id: "s-1",
      title: "Draft",
      kind: "problem_brief",
      added: "2026-01-01T00:00:00Z",
    };
    await project.record({
      type: "plan.saved",
      plan: { steps: [step], updatedAt: step.added },
    });
    await project.file({
      kind: "build_plan",
      title: "Build plan",
      content: "# Earlier plan",
    });
    const added = "2026-01-01T00:01:00Z";
    await project.record({
      type: "plan.saved",
      plan: {
        steps: [{ ...step, kind: "build_plan", added }],
        updatedAt: added,
      },
    });
    const filed = project.artifact("build_plan")?.filedSeq;
    if (filed === undefined) throw new Error("Missing build plan sequence");
    expect(project.data.stepAddedSeq?.[step.id]).toBeGreaterThan(filed);
    expect(session.planSteps()[0]?.state).toBe("not_started");
  });

  test("only gated documents show a summary and duplicate approval wakes once", async () => {
    await session.project.file({
      kind: "problem_brief",
      title: "Problem Brief",
      content: "# Brief\nDetails",
    });
    expect(
      pendingDocumentApproval(session.project.data, session.planSteps(), {
        design: true,
        build: true,
      }),
    ).toBeNull();

    // Adopt build-web-app plan (which gates build_plan approval).
    let stepNum = 0;
    const steps = readyPlanSteps(
      CATALOG,
      "build-web-app",
      () => `s-${String(++stepNum)}`,
    );
    if (!steps) throw new Error("build-web-app plan missing");
    await session.project.record({
      type: "plan.saved",
      plan: { steps, updatedAt: new Date().toISOString() },
    });

    const buildPlan = await session.project.file({
      kind: "build_plan",
      title: "Build Plan",
      content:
        "# Build Plan\n\n## In short\n\n- **Stack**: Bun server with SQLite.\n- **First slice**: Live order board with pickup status.",
    });

    await session.project.file({
      kind: "user_manual",
      title: "Manual",
      content: "# Instructions",
    });

    const convRes = await router.handle(
      new Request(
        "http://localhost/api/tenants/ws-cutover/projects/proj-cutover/conversation",
      ),
    );
    expect(convRes?.status).toBe(200);
    const convBody = ProjectConversation.assert(await convRes?.json());
    expect(convBody.pendingDocumentApproval).toEqual({
      artifactId: buildPlan.artifactId,
      kind: "build_plan",
      title: "Build Plan",
      version: 1,
      gated: true,
      summary:
        "- **Stack**: Bun server with SQLite.\n- **First slice**: Live order board with pickup status.",
    });

    const approveUrl = `http://localhost/api/tenants/ws-cutover/projects/proj-cutover/artifacts/${buildPlan.artifactId}/approval`;
    const firstDone = waitForRunEnd(session);
    const firstApprove = await router.handle(
      new Request(approveUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      }),
    );
    expect(firstApprove?.status).toBe(200);
    await firstDone;
    expect(inferenceCalls).toHaveLength(1);

    // Duplicate approval for v1 returns 200 without waking the coordinator a second time.
    const secondApprove = await router.handle(
      new Request(approveUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      }),
    );
    expect(secondApprove?.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(inferenceCalls).toHaveLength(1);
  });

  const PNG = new File(
    [
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        "base64",
      ),
    ],
    "a.png",
  );

  const post = (path: string, init: RequestInit) =>
    router.handle(
      new Request(
        `http://localhost/api/tenants/ws-cutover/projects/proj-cutover/${path}`,
        { method: "POST", ...init },
      ),
    );

  test("a queued pane approval checks the version after the preceding filing", async () => {
    const { project } = session;
    const brief = { kind: "problem_brief", title: "Brief", content: "First" };
    const first = await project.file(brief);
    const revision = project.file({ ...brief, content: "Second" });
    const approval = project.approve(first.artifactId, first.version, "pane");
    await rejects(approval, StaleDocumentVersionError);
    await revision;
    expect(project.artifact(first.artifactId)?.approvedVersion).toBeUndefined();
    const recorded = await project.approve(
      first.artifactId,
      first.version,
      "screen",
    );
    expect(recorded).toBe(true);
    expect(project.artifact(first.artifactId)?.approvedVersion).toBe(
      first.version,
    );
  });

  test("stale pane approval returns 409 without recording or waking, then the latest version succeeds", async () => {
    const { project } = session;
    const plan = { kind: "build_plan", title: "Plan", content: "First" };
    const first = await project.file(plan);
    const latest = await project.file({ ...plan, content: "Second" });
    const approve = (version: number, sha256: string) =>
      post(`artifacts/${first.artifactId}/approval`, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version, sha256 }),
      });
    const before = project.history().length;
    const stale = await approve(first.version, first.sha256);
    expect(stale?.status).toBe(409);
    const error = await stale?.json();
    expect(error).toMatchObject({ code: "stale_document_version" });
    expect(project.history()).toHaveLength(before);
    expect(project.artifact(first.artifactId)?.approvedVersion).toBeUndefined();
    expect(inferenceCalls).toHaveLength(0);

    const done = waitForRunEnd(session);
    const current = await approve(latest.version, latest.sha256);
    expect(current?.status).toBe(200);
    await done;
    expect(project.artifact(first.artifactId)?.approvedVersion).toBe(
      latest.version,
    );
    expect(inferenceCalls).toHaveLength(1);
  });

  const uploadFile = async (file: File, fields: Record<string, string>) => {
    const form = new FormData();
    form.append("file", file);
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    const res = await post("materials", { body: form });
    const { materials } = MaterialReceipt.assert(await res?.json());
    return materials.map(({ artifactId }) => artifactId);
  };

  const uploadPng = (fields: Record<string, string>) => uploadFile(PNG, fields);

  const postAnswer = (questionId: string, answer: GivenQuestionAnswer) =>
    post("answers", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId, answer }),
    });

  const choice = (id: string, custom: boolean) => ({
    id,
    header: id,
    question: `Which ${id}?`,
    options: [
      { label: "One", description: "The first" },
      { label: "Two", description: "The second" },
    ],
    multiple: false,
    custom,
  });

  const expectImageBlock = (turn: string | undefined) => {
    expect(turn).toContain('"type":"image"');
    expect(turn).toContain('"kind":"blob"');
    expect(turn).toContain("inputs/a.png");
  };

  test("an upload with a message reaches the model as an image and leaves an open question open", async () => {
    const question = await session.project.ask({
      asked: { questions: [choice("color", true)] },
    });
    await session.note("Designer tweak applied.", false);
    const done = waitForRunEnd(session);
    await uploadPng({ message: "Use this logo" });
    await done;
    expect(inferenceCalls).toHaveLength(1);
    expectImageBlock(inferenceCalls[0]);
    expect(inferenceCalls[0]).toContain("Designer tweak applied.");
    expect(inferenceCalls[0]).toContain("Use this logo");
    expect(session.project.openQuestions().map(({ id }) => id)).toEqual([
      question.id,
    ]);
  });

  test("an SVG upload does not forward an image block to the model", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    const done = waitForRunEnd(session);
    await uploadFile(new File([svg], "logo.svg"), {
      message: "Use this vector logo",
    });
    await done;
    expect(inferenceCalls).toHaveLength(1);
    expect(inferenceCalls[0]).toContain("inputs/logo.svg");
    expect(inferenceCalls[0]).not.toContain('"type":"image"');
  });

  test("spoofed and oversized images go by path only, while misnamed rasters use their real type", async () => {
    const fakeDone = waitForRunEnd(session);
    await uploadFile(new File(["not actually a png"], "fake.png"), {
      message: "Inspect fake png",
    });
    await fakeDone;
    expect(inferenceCalls[0]).toContain("inputs/fake.png");
    expect(inferenceCalls[0]).not.toContain('"type":"image"');

    const oversized = new Uint8Array(5 * 1024 * 1024 + 1);
    oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const bigDone = waitForRunEnd(session);
    await uploadFile(new File([oversized], "huge.png"), {
      message: "Inspect huge png",
    });
    await bigDone;
    expect(inferenceCalls[1]).toContain("inputs/huge.png");
    expect(inferenceCalls[1]).not.toContain('"type":"image"');

    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const misnamedDone = waitForRunEnd(session);
    await uploadFile(new File([jpegBytes], "photo.png"), {
      message: "Inspect misnamed jpeg",
    });
    await misnamedDone;
    expect(inferenceCalls[2]).toContain('"type":"image"');
    expect(inferenceCalls[2]).toContain('"mediaType":"image/jpeg"');
  });

  test("files uploaded for an answer wake the coordinator once, with every pick kept", async () => {
    const question = await session.project.ask({
      asked: { questions: [choice("layout", false), choice("color", true)] },
    });
    const attachments = await uploadPng({ deliver: "false" });
    expect(session.project.openQuestions()).toHaveLength(1);
    expect(wakingUnhandled(session.project.history())).toHaveLength(0);

    const answers = { layout: ["Two"], color: ["One"] };
    const done = waitForRunEnd(session);
    const res = await postAnswer(question.id, {
      answers,
      details: { color: "like the logo" },
      attachments,
    });
    expect(res?.status).toBe(200);
    await done;
    const recorded = session.project
      .history()
      .find((event) => event.type === "answer" && event.id === question.id);
    expect(recorded).toMatchObject({
      answer: {
        answers: { ...answers, color: ["One", "like the logo"] },
        attachments,
      },
    });
    expect(inferenceCalls).toHaveLength(1);
    expectImageBlock(inferenceCalls[0]);
  });

  test("replacing a detached file with the same name refuses the stale attachment id and sends the new one", async () => {
    const question = await session.project.ask({
      asked: { questions: [choice("approve", false)] },
    });
    const [firstId] = await uploadPng({ deliver: "false" });
    if (!firstId) throw new Error("expected first attachment id");
    await session.project.detach(firstId, async () => {});

    const replacement = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])],
      "a.png",
    );
    const [secondId] = await uploadFile(replacement, { deliver: "false" });
    if (!secondId) throw new Error("expected replacement attachment id");
    expect(secondId).not.toBe(firstId);

    await rejects(
      session.answer(question.id, {
        answers: { approve: ["One"] },
        attachments: [firstId],
      }),
    );
    expect(session.project.openQuestions()).toHaveLength(1);

    const done = waitForRunEnd(session);
    const res = await postAnswer(question.id, {
      answers: { approve: ["One"] },
      attachments: [secondId],
    });
    expect(res?.status).toBe(200);
    await done;
    expect(inferenceCalls).toHaveLength(1);
    expect(inferenceCalls[0]).toContain('"type":"image"');
    expect(inferenceCalls[0]).toContain('"mediaType":"image/jpeg"');
    expect(inferenceCalls[0]).toContain("inputs/a.png");
  });

  test("an answer naming a file that was never attached is refused and changes nothing", async () => {
    const question = await session.project.ask({
      asked: { questions: [choice("approve", false)] },
    });
    const answer = {
      answers: { approve: ["One"] },
      attachments: ["missing.png"],
    };
    await rejects(session.answer(question.id, answer));
    expect(session.project.openQuestions()).toHaveLength(1);
  });

  test("a screen answered with files saves its output and resumes the call that waited on it", async () => {
    let stepNum = 0;
    const steps = readyPlanSteps(
      CATALOG,
      "guided-design",
      () => `s-${String(++stepNum)}`,
    );
    if (!steps) throw new Error("guided-design plan missing");
    await session.project.record({
      type: "plan.saved",
      plan: { steps, updatedAt: new Date().toISOString() },
    });
    await session.project.record({
      type: "values.saved",
      values: {
        "requirements.outline": {
          mostlyOn: "computer",
          sections: [
            { name: "Overview", pages: ["Home"] },
            { name: "Tasks", pages: ["Board"] },
          ],
          lists: [
            { name: "Tasks", fields: ["Title", "Status"], compared: true },
          ],
        },
      },
    });

    const picker = await session.project.ask({
      asked: { plugin: "designer", action: "design-application", input: {} },
      resume: {
        mode: "rerun",
        call: { plugin: "designer", action: "decide-layout", input: {} },
      },
    });

    const attachments = await uploadPng({ deliver: "false" });
    const done = waitForRunEnd(session);
    const res = await postAnswer(picker.id, {
      output: { path: "inspiration", ideas: "Clean and minimal" },
      attachments,
    });
    expect(res?.status).toBe(200);
    await done;
    expect(session.project.openQuestions().map(({ asked }) => asked)).toEqual([
      expect.objectContaining({ plugin: "designer", action: "decide-layout" }),
    ]);
    expectImageBlock(inferenceCalls[0]);
  });

  test("POST /materials keeps every distinct file once when names repeat", async () => {
    const url =
      "http://localhost/api/tenants/ws-cutover/projects/proj-cutover/materials";
    const inputs = join(session.coordinatorWorkspace, "inputs");
    const upload = async (...files: File[]) => {
      const form = new FormData();
      for (const file of files) form.append("file", file);
      const res = await router.handle(
        new Request(url, { method: "POST", body: form }),
      );
      const { materials } = MaterialReceipt.assert(await res?.json());
      return materials.map(({ artifactId }) => artifactId);
    };
    const titles = () =>
      session.project.data.artifacts.map(({ title }) => title).sort();
    const served = async (artifactId: string) => {
      const res = await router.handle(new Request(`${url}/${artifactId}`));
      if (!res) throw new Error("expected the attached file");
      const bytes = await res.arrayBuffer();
      return Buffer.from(bytes).toString("latin1");
    };

    const [one, two, three, ...repeats] = await upload(
      new File(["one"], "images.jpeg"),
      new File(["two"], "images.jpeg"),
      new File(["three"], "IMAGES.jpeg"),
      new File(["two"], "images.jpeg"),
    );
    if (!one || !two || !three) throw new Error("expected three receipts");
    expect(repeats).toEqual([]);
    const names = ["IMAGES-3.jpeg", "images-2.jpeg", "images.jpeg"];
    expect(titles()).toEqual(names);
    const onDisk = await readdir(inputs);
    expect(onDisk.sort()).toEqual(names);
    expect(await served(two)).toBe("two");

    // The first name is free again, and the same bytes are still held under the second.
    await router.handle(new Request(`${url}/${one}`, { method: "DELETE" }));
    expect(await upload(new File(["two"], "images.jpeg"))).toEqual([two]);
    expect(titles()).toEqual(["IMAGES-3.jpeg", "images-2.jpeg"]);

    // The person's own numbered name is no copy, whichever file comes first.
    const numbered = await upload(
      new File(["same"], "page-2.txt"),
      new File(["same"], "page.txt"),
    );
    expect(numbered).toHaveLength(2);

    // One decoded text with two byte forms, then one binary under two media types.
    const [plain, marked] = await upload(
      new File(["A"], "a.txt"),
      new File([new Uint8Array([0xef, 0xbb, 0xbf, 0x41])], "a.txt"),
    );
    if (!plain || !marked) throw new Error("expected two receipts");
    expect(await served(plain)).toBe("A");
    expect(await served(marked)).toBe("\xef\xbb\xbfA");
    const binary = new Uint8Array([0xff, 0x00]);
    const same = await upload(
      new File([binary], "b.bin", { type: "image/png" }),
      new File([binary], "b.bin", { type: "application/pdf" }),
    );
    expect(same).toHaveLength(1);

    // A numbered name still fits on disk, and uploads at once never share one.
    const long = `${"é".repeat(125)}.txt`;
    await Promise.all([
      upload(new File(["1"], long)),
      upload(new File(["2"], long)),
    ]);
    const longNames = titles().filter((title) => title.startsWith("é"));
    expect(longNames).toHaveLength(2);
    for (const name of longNames)
      expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);

    await mkdir(join(inputs, "blocked.txt"));
    const before = titles();
    const blocked = await Promise.allSettled([
      upload(new File(["x"], "blocked.txt")),
    ]);
    expect(blocked[0]?.status).toBe("rejected");
    expect(titles()).toEqual(before);
  });

  test("GET /materials/:artifactId shows real images inline, downloads the rest, and stays inside its project", async () => {
    const at = (path: string) =>
      router.handle(
        new Request(
          `http://localhost/api/tenants/ws-cutover/projects/proj-cutover/materials/${path}`,
        ),
      );
    const asPng = (bytes: string) =>
      `data:image/png;base64,${Buffer.from(bytes, "latin1").toString("base64")}`;
    const attach = (title: string, bytes: string) =>
      session.project.attach(
        { title, bytes: Buffer.from(bytes, "latin1") },
        async () => {},
      );
    const png = "\x89PNG\r\n\x1a\n";
    const image = await attach("logo.png", png);

    const versioned = await at(`${image.artifactId}?v=1`);
    if (!versioned) throw new Error("expected versioned material response");
    expect(versioned.headers.get("content-type")).toBe("image/png");
    expect(versioned.headers.get("content-disposition")).toBe("inline");
    expect(versioned.headers.get("cache-control")).toBe(
      "private, max-age=31536000, immutable",
    );
    expect(Buffer.from(await versioned.arrayBuffer()).toString("latin1")).toBe(
      png,
    );
    const latest = await at(image.artifactId);
    expect(latest?.headers.get("cache-control")).toBe("private, no-store");
    expect((await at(`${image.artifactId}?v=2`))?.status).toBe(404);

    for (const [title, body] of [
      ["x.svg", "<svg onload='alert(1)'/>"],
      ["x.png", "<script>alert(1)</script>"],
    ] as const) {
      const { artifactId } = await attach(title, body);
      const res = await at(`${artifactId}?v=1`);
      expect(res?.headers.get("content-type")).toBe("application/octet-stream");
      expect(res?.headers.get("content-disposition")).toStartWith("attachment");
      expect(res?.headers.get("x-content-type-options")).toBe("nosniff");
    }

    const document = await session.project.file({
      kind: "problem_brief",
      title: "Brief",
      content: asPng(png),
    });
    expect((await at(document.artifactId))?.status).toBe(404);
    expect((await at("accepted"))?.status).toBe(200);

    const other = await Session.open("proj-other", {
      ...session.options,
      dataDirectory: join(tempDir, "other"),
    });
    try {
      const foreign = await other.project.attach(
        { title: "secret.png", bytes: Buffer.from("secret") },
        async () => {},
      );
      expect((await at(foreign.artifactId))?.status).toBe(404);
    } finally {
      await other.close();
    }
  });

  test("GET /stream sends an immediate initial status chunk and replays missed events via Last-Event-ID", async () => {
    const ended = waitForRunEnd(session);
    const first = await session.tell("First message");
    if (!first) throw new Error("Expected first message to be recorded");
    await ended;
    const second = session.project
      .history()
      .findLast(
        (event) => event.type === "message" && event.from === "builder",
      );
    if (!second) throw new Error("Expected assistant reply to be recorded");

    const controller = new AbortController();
    const streamRes = await router.handle(
      new Request(
        "http://localhost/api/tenants/ws-cutover/projects/proj-cutover/stream",
        {
          headers: { "last-event-id": String(first.seq) },
          signal: controller.signal,
        },
      ),
    );
    expect(streamRes?.status).toBe(200);
    const reader = streamRes?.body?.getReader();
    if (!reader) throw new Error("Expected readable SSE body");

    let text = "";
    const decoder = new TextDecoder();
    const deadline = Date.now() + 500;
    while (
      Date.now() < deadline &&
      !(text.includes("Acknowledged.") && text.includes("event: status"))
    ) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value);
    }
    controller.abort();
    expect(text).toContain("event: status");
    expect(text).toContain(`id: ${String(second.seq)}`);
    expect(text).toContain("event: message.created");
    expect(text).toContain("Acknowledged.");
    expect(text).not.toContain("First message");
    // Replay events must arrive before the trailing status advances seq.
    expect(text.indexOf("event: message.created")).toBeLessThan(
      text.indexOf("event: status"),
    );
  });

  test("GET /stream clamps stale high Last-Event-ID cursor so subsequent live events are delivered", async () => {
    const controller = new AbortController();
    const streamRes = await router.handle(
      new Request(
        "http://localhost/api/tenants/ws-cutover/projects/proj-cutover/stream?lastEventId=9999",
        { signal: controller.signal },
      ),
    );
    expect(streamRes?.status).toBe(200);
    const reader = streamRes?.body?.getReader();
    if (!reader) throw new Error("Expected readable SSE body");

    const decoder = new TextDecoder();
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain("event: status");

    const liveTurn = waitForRunEnd(session);
    await session.tell("Live after stale cursor");
    await liveTurn;
    // The turn has ended, so closing the stream leaves every event of the turn buffered to drain.
    controller.abort();

    let text = "";
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value);
    }
    const lastFrame = text.trimEnd().split("\n\n").at(-1) ?? "";
    expect(lastFrame).toStartWith("event: status\n");
    expect(lastFrame).toContain('"status":"idle"');
    expect(text.indexOf('"role":"assistant"')).toBeGreaterThan(-1);
    expect(text.indexOf('"role":"assistant"')).toBeLessThan(
      text.lastIndexOf("event: status\n"),
    );
    expect(text).toContain("Live after stale cursor");
    expect(text).toContain(
      'event: message.delta\ndata: {"text":"Acknowledged."}\n\n',
    );
    expect(text).not.toContain("event: run\n");
  });

  test("approvalDocumentSummary preserves In short Markdown, falls back cleanly, clips safely, and runs linearly", () => {
    const inShortBullets = [
      "- **Order board** tracks [pickup times](https://example.com) for `build_plan`.",
      "- **Alerts** fire before Saturday rushes.",
      "- **Fallback** exports printable paper slips.",
    ].join("\n");
    expect(
      approvalDocumentSummary(
        `# Requirements\n\n## In short\n\n${inShortBullets}\n\n## Scope\n\nDetails.`,
      ),
    ).toBe(inShortBullets);

    // A document with > 10 KB of prose before `## In short` still extracts `## In short`.
    const longLead = `${"Background context about the bakery workflow. ".repeat(300)}\n\n`;
    expect(
      approvalDocumentSummary(
        `# Requirements\n\n${longLead}## In short\n\n- **One board** for counter and kitchen.\n- **Zero paper** on Saturday mornings.`,
      ),
    ).toBe(
      "- **One board** for counter and kitchen.\n- **Zero paper** on Saturday mornings.",
    );

    expect(
      approvalDocumentSummary(
        "# Brief\n\n## Summary\n\nLatency < 200ms and uptime > 99.9% with **zero** dropped orders.",
      ),
    ).toBe("Latency < 200ms and uptime > 99.9% with **zero** dropped orders.");

    expect(
      approvalDocumentSummary(
        "---\ntitle: Spec\nowner: product\n---\n\n# Spec\n\nCounter staff track weekend cake orders from phone call to pickup.\n\n## Details\n\nMore.",
      ),
    ).toBe(
      "Counter staff track weekend cake orders from phone call to pickup.",
    );

    expect(
      approvalDocumentSummary(
        "# Build Plan\n\n## Goal\n\nTurn the approved design into a working release notes app.\n\n## Stack\n\nHono and React.",
      ),
    ).toBe("Turn the approved design into a working release notes app.");

    expect(
      approvalDocumentSummary("---\ntitle: Empty\n---\n\n# Only Title\n"),
    ).toBeUndefined();

    const emojiDoc = `## In short\n\n${"a".repeat(1198)}🚀 extra words beyond limit.`;
    const clipped = approvalDocumentSummary(emojiDoc);
    expect(clipped).toBeDefined();
    expect(Array.from(clipped ?? "").length).toBeLessThanOrEqual(1200);
    expect(clipped?.endsWith("…")).toBe(true);
    expect(/[\uD800-\uDFFF]/.test(clipped!.replace(/🚀/g, ""))).toBe(false);

    const pathologicalInputs = [
      "[".repeat(200_000),
      "![".repeat(100_000),
      "<a".repeat(100_000),
      "```\n".repeat(20_000),
      `## In short${" ".repeat(100_000)}x\n\nBody text.`,
    ];
    for (const input of pathologicalInputs) {
      const started = performance.now();
      const result = approvalDocumentSummary(input);
      expect(performance.now() - started).toBeLessThan(50);
      expect(result === undefined || Array.from(result).length <= 1200).toBe(
        true,
      );
    }
  });

  test("POST /answers accepts { questionId, answer } and closes the open question", async () => {
    const q = await session.project.ask({
      asked: {
        questions: [
          {
            id: "q1",
            header: "Color",
            question: "Pick a color",
            options: [{ label: "Blue", description: "Calm blue" }],
            multiple: false,
            custom: true,
          },
        ],
      },
    });
    const res = await router.handle(
      new Request(
        "http://localhost/api/tenants/ws-cutover/projects/proj-cutover/answers",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            questionId: q.id,
            answer: { answers: { q1: ["Blue"] } },
          }),
        },
      ),
    );
    expect(res?.status).toBe(200);
    expect(await res?.json()).toEqual({ questionId: q.id });
    expect(session.project.openQuestions()).toHaveLength(0);
    expect(
      type({ questionId: "string > 0" }).allows({ questionId: q.id }),
    ).toBe(true);
  });

  test("POST /answers with details projects as answered (not withdrawn) and delivers details to the coordinator", async () => {
    const q = await session.project.ask({
      asked: {
        questions: [
          {
            id: "q1",
            header: "Platform",
            question: "What kind of app?",
            options: [{ label: "Phone app", description: "Mobile" }],
            multiple: false,
            custom: true,
          },
          {
            id: "q2",
            header: "Main use",
            question: "What moment is this for?",
            options: [{ label: "Quick check", description: "At a glance" }],
            multiple: false,
            custom: true,
          },
        ],
      },
    });
    const runEnded = waitForRunEnd(session);
    const res = await router.handle(
      new Request(
        "http://localhost/api/tenants/ws-cutover/projects/proj-cutover/answers",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            questionId: q.id,
            answer: {
              answers: { q1: ["Phone app"], q2: ["Quick check"] },
              details: { q2: "Drop dead gorgeous animated UI" },
            },
          }),
        },
      ),
    );
    expect(res?.status).toBe(200);
    await runEnded;

    const convRes = await router.handle(
      new Request(
        "http://localhost/api/tenants/ws-cutover/projects/proj-cutover/conversation",
      ),
    );
    expect(convRes?.status).toBe(200);
    const conv = ProjectConversation(await convRes?.json());
    if (conv instanceof type.errors) throw new Error(conv.summary);
    const recorded = conv.questions.find((item) => item.questionId === q.id);
    expect(recorded?.status).toBe("answered");
    if (recorded?.status !== "answered")
      throw new Error("expected answered question");
    expect(
      "answers" in recorded.answer ? recorded.answer.answers["q2"] : undefined,
    ).toEqual(["Quick check", "Drop dead gorgeous animated UI"]);
    expect(
      inferenceCalls.some((call) =>
        call.includes("Drop dead gorgeous animated UI"),
      ),
    ).toBe(true);
  });

  test("GET /acceptance and /manual answer 200 null when absent and keep 404 for projects out of reach", async () => {
    await dbModule.migrate();
    const store = await Store.open();
    store.state.projects.push({ ...record, status: "archived" });
    const projects = new Projects(store, {} as never, tempDir, forwarder);
    const appRouter = new Router();
    projects.mount(appRouter);
    const read = (path: string) =>
      appRouter.fetch(new Request(`http://localhost/api/tenants/${path}`));
    try {
      for (const route of ["acceptance", "manual"]) {
        const absent = await read(`ws-cutover/projects/proj-cutover/${route}`);
        expect(absent.status).toBe(200);
        expect(await absent.json()).toBeNull();
        const missing = await read(`ws-cutover/projects/proj-none/${route}`);
        expect(missing.status).toBe(404);
        const foreign = await read(`ws-other/projects/proj-cutover/${route}`);
        expect(foreign.status).toBe(404);
      }
    } finally {
      await projects.stop();
    }
  });

  test("live key/provider updates, contextWindow, searchTools, and OAuth unauthorized handling", async () => {
    const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
    const spies: { mockRestore(): void }[] = [readSpy];
    let projects: Projects | undefined;
    try {
      const store = await Store.open();
      const vault = await Vault.open(join(tempDir, "vault.key"));
      store.save = vault.save = async () => {};
      const tid = record.tenantId;
      const p = "/projects/proj-live";
      store.state.projects.push({
        ...record,
        projectId: "proj-live",
        profile: "chatgpt_default",
      });
      const cred = await vault.addCredential({
        tenantId: tid,
        providerId: "chatgpt",
        name: "c",
        type: "oauth_token",
        secret: '{"access":"a"}',
      });
      vault.data.catalog.push({
        ...stamp(tid),
        name: "c",
        plugin: "chatgpt",
        baseURL: "https://x",
        credentialId: cred.id,
        disabled: false,
      });
      const keys = new ChatGptKeys(vault);
      const creds = await PluginCredentials.open(
        vault,
        new URL("http://127.0.0.1:1"),
      );
      const settings = new Settings(store, vault, keys, creds);
      projects = new Projects(store, settings, tempDir, forwarder);
      const appRouter = new Router(store);
      settings.mount(appRouter);
      projects.mount(appRouter);
      let tools: () => readonly HostTool[] = () => [];
      const usedModels: Model[] = [];
      const baseImpl = inferenceSpy.getMockImplementation();
      const u = { id: "u1", name: "U", email: "u@e" };
      const keyForSpy = spyOn(keys, "keyFor");
      spies.push(
        keyForSpy,
        spyOn(authModule, "personOf").mockReturnValue(u),
        spyOn(authModule, "mayChange").mockReturnValue(true),
        spyOn(authModule, "requireWorkspaceChange").mockImplementation(
          () => {},
        ),
      );
      sandboxSpy.mockImplementation(
        async (_r: string, next: () => HostTool[]) => {
          tools = next;
          return { target: makeStubTarget(), close: async () => {} };
        },
      );
      inferenceSpy.mockImplementation(
        (model: Model, opts?: aiModule.ModelInferenceOptions) => {
          usedModels.push(model);
          if (!baseImpl) throw new Error("missing base");
          return baseImpl(model, opts);
        },
      );
      const req = (s: string, body?: object) =>
        appRouter.fetch(
          new Request(
            `http://localhost/api/tenants/${tid}${s}`,
            body ? { method: "POST", body: JSON.stringify(body) } : undefined,
          ),
        );
      const core = projects.core();
      const turn = async (content: string) => {
        expect((await req(`${p}/messages`, { content })).status).toBe(202);
        const id = await core.findProjectRun("proj-live");
        if (id) await core.waitIdle(id);
      };
      keyForSpy.mockRejectedValueOnce(new Error("Expired."));
      expect((await req(`${p}/messages`, { content: "a" })).status).toBe(409);
      expect((await req(`${p}/plan`)).status).toBe(200);
      await turn("Open");
      expect(usedModels.at(-1)?.provider).toBe("chatgpt");
      expect(tools().some((t) => t.name === "search")).toBe(false);
      keyForSpy.mockRejectedValue(new Error("Gone."));
      await turn("Fail");
      expect(usedModels.length).toBe(1);
      const conv = await (await req(`${p}/conversation`)).json();
      expect(conv).toMatchObject({ status: "error", error: "Gone." });
      vault.data.catalog.forEach((row) => (row.disabled = true));
      await req("/settings/custom-providers", {
        name: "Q",
        connection: {
          api: "openai-compatible",
          baseURL: "http://127.0.0.1:2",
          secret: "sk-1",
        },
        models: [{ id: "qwen/q3", contextWindow: 65_536 }],
      });
      await turn("Qwen");
      expect(usedModels.at(-1)?.key).toBe("sk-1");
      expect(usedModels.at(-1)?.provider).toBe("openai-compatible");
      expect(tools().some((t) => t.name === "search")).toBe(true);
      const uTool = tools().find((t) => t.name === "usage");
      const uRes = await uTool?.run({}, { cwd: tempDir });
      expect(uRes).toMatchObject({
        data: { model: { contextWindow: 65_536 } },
      });
      const customCred = vault.data.credentials.at(-1);
      if (customCred) await vault.replaceSecret(tid, customCred.id, "sk-2");
      await turn("Rotated");
      expect(usedModels.at(-1)?.key).toBe("sk-2");
    } finally {
      for (const spy of spies) spy.mockRestore();
      await projects?.stop();
    }
  });

  test("GET /conversation surfaces Core Failure.code alongside error", async () => {
    inferenceSpy.mockImplementationOnce(() => ({
      complete: async () => ({
        ok: false as const,
        error: {
          code: "rate-limited",
          message: "openai 429: Too many requests",
          retryable: false,
        },
      }),
    }));
    const failingSession = await Session.open("proj-error", {
      projectName: () => ({ state: "named", title: "Test" }),
      dataDirectory: tempDir,
      model: TEST_MODEL,
      access: TEST_ACCESS,
      tenantId: record.tenantId,
      forwarder,
      coreDbPath: ":memory:",
    });
    try {
      const failingRouter = makeRouter(failingSession, {
        ...record,
        projectId: "proj-error",
      });
      const done = waitForRunEnd(failingSession);
      await failingSession.tell("Say hello");
      await done;
      const convRes = await failingRouter.handle(
        new Request(
          "http://localhost/api/tenants/ws-cutover/projects/proj-error/conversation",
        ),
      );
      expect(convRes?.status).toBe(200);
      const conv = ProjectConversation.assert(await convRes?.json());
      expect(conv.status).toBe("error");
      expect(conv.errorCode).toBe("rate-limited");
      expect(conv.error).toBe("openai 429: Too many requests");
    } finally {
      await failingSession.close();
    }
  });
});
