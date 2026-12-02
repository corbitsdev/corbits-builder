import { expect, spyOn, test } from "bun:test";
import { Hono } from "hono";
import { unzip } from "@corbits/zip";
import type { TenantEnv } from "@intx/hub-api";
import { getLogger } from "@intx/log";
import { diagnosticsWording } from "../config/diagnostics.ts";
import {
  DiagnosticsManifest,
  DiagnosticsProject,
} from "@corbits-builder/schemas/diagnostics";
import type { Actor } from "../lib/actor.ts";
import { ProjectError } from "../projects/errors.ts";
import { REDACTED } from "./redact.ts";
import { mountDiagnosticsRoutes } from "./routes.ts";
import {
  createDiagnosticsService,
  type DiagnosticsStore,
  type StoredRun,
} from "./service.ts";

const WORKSPACE: Actor = { tenantId: "tnt_workspace", principalId: "prn_ada" };
const PROJECT_A = "prj_bakery";
const PROJECT_B = "prj_florist";
const FOLDER_A = `projects/bakery-orders-${PROJECT_A}`;
const FOLDER_B = `projects/florist-site-${PROJECT_B}`;
const TOKEN = "ghp_0123456789abcdefghijABCDEFGHIJ012345";
const PRIVATE = "bluebird-launch-codename";

const run = (runId: string, values: Partial<StoredRun> = {}): StoredRun => ({
  runId,
  address: `${runId}@agents.example.com`,
  status: "completed",
  createdAt: new Date("2026-04-01T10:00:00.000Z"),
  endedAt: new Date("2026-04-01T10:05:00.000Z"),
  failureCode: undefined,
  failureMessage: undefined,
  ...values,
});

function fakeStore(options: { manages?: boolean } = {}): DiagnosticsStore {
  const projects: Record<string, { title: string; runs: StoredRun[] }> = {
    [PROJECT_A]: {
      title: "Bakery orders",
      runs: [
        run("wfr_broken"),
        run("wfr_failed", {
          status: "failed",
          endedAt: undefined,
          failureCode: "tool_failed",
          failureMessage: `push refused for ${TOKEN}`,
        }),
      ],
    },
    [PROJECT_B]: { title: "Florist site", runs: [] },
  };
  const tenantOf = (projectId: string) => `tnt_${projectId}`;
  const owned = (actor: Actor) =>
    Object.entries(projects).find(([id]) => tenantOf(id) === actor.tenantId);
  return {
    now: () => new Date("2026-04-02T08:00:00.000Z"),
    async project(actor, projectId) {
      const found = projects[projectId];
      if (!found) throw new ProjectError(404, "project_not_found");
      if (actor.tenantId !== tenantOf(projectId))
        throw new ProjectError(403, "forbidden");
      return {
        title: found.title,
        privateValues: { "launch.codename": PRIVATE },
      };
    },
    async workspaceProjects(actor) {
      if (options.manages === false)
        throw new ProjectError(403, "diagnostics_management_required");
      return Object.keys(projects).map((projectId) => ({
        projectId,
        actor: {
          tenantId: tenantOf(projectId),
          principalId: actor.principalId,
        },
      }));
    },
    async runs(actor) {
      return owned(actor)?.[1].runs ?? [];
    },
    async runEvents(stored) {
      if (stored.runId === "wfr_broken") throw new Error("missing git object");
      return [
        {
          seq: 1,
          type: "StepFailed",
          body: {
            headers: { Authorization: `token ${TOKEN}` },
            error: `git push https://x:${TOKEN}@github.com/acme/app failed for ${PRIVATE}`,
          },
        },
      ];
    },
    async audit() {
      return [
        {
          id: "evt_1",
          eventType: "project.created",
          occurredAt: "2026-04-01T09:00:00.000000Z",
        },
      ];
    },
    spans: () => [
      {
        traceKey: "turn-1",
        key: "tool:call-1",
        parentKey: "turn",
        name: "execute_tool bash",
        kind: "tool",
        startTime: 100,
        endTime: 180,
        attributes: {
          "gen_ai.tool.name": "bash",
          apiKey: "opaque-credential",
          "launch.codename": "private-by-name",
          "gen_ai.usage.input_tokens": 123,
          "gen_ai.tool.call.arguments": JSON.stringify({
            command: `GITHUB_TOKEN=${TOKEN} git push`,
            note: PRIVATE,
          }),
        },
      },
    ],
  };
}

function testApp(
  store: DiagnosticsStore,
  as: { actor: Actor; kind: string } = { actor: WORKSPACE, kind: "user" },
) {
  const app = new Hono<TenantEnv>();
  app.use("*", async (c, next) => {
    c.set("tenant", { id: as.actor.tenantId } as never);
    c.set("principal", { id: as.actor.principalId, kind: as.kind } as never);
    c.set("user", { id: "usr_ada" } as never);
    await next();
  });
  mountDiagnosticsRoutes(app, createDiagnosticsService(store));
  return app;
}

const projectActor = (projectId: string) => ({
  actor: { tenantId: `tnt_${projectId}`, principalId: "prn_ada" },
  kind: "user",
});

async function files(response: Response) {
  const entries = await unzip(new Uint8Array(await response.arrayBuffer()));
  return new Map(
    entries.map((entry) => [entry.path, new TextDecoder().decode(entry.data)]),
  );
}

test("a project's trace is a zip of its run logs, spans and audit events with every secret removed", async () => {
  const app = testApp(fakeStore(), projectActor(PROJECT_A));

  const response = await app.request(`/projects/${PROJECT_A}/trace/archive`);

  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/zip");
  expect(response.headers.get("content-disposition")).toContain(
    `"bakery-orders-${PROJECT_A}-trace.zip"`,
  );
  expect(response.headers.get("cache-control")).toBe("no-store");
  const archive = await files(response);
  expect([...archive.keys()].sort()).toEqual([
    "manifest.json",
    `${FOLDER_A}/audit.json`,
    `${FOLDER_A}/project.json`,
    `${FOLDER_A}/runs/wfr_failed.jsonl`,
    `${FOLDER_A}/spans.json`,
  ]);
  for (const [path, text] of archive) {
    expect(`${path}: ${text}`).not.toContain(TOKEN);
    expect(`${path}: ${text}`).not.toContain(PRIVATE);
  }
  expect(
    DiagnosticsManifest.assert(JSON.parse(archive.get("manifest.json")!)),
  ).toEqual({
    format: "corbits-builder.diagnostics",
    version: 1,
    scope: "project",
    exportedAt: "2026-04-02T08:00:00.000Z",
    redaction: "credentials_and_private_values_removed",
    projects: [{ projectId: PROJECT_A, directory: FOLDER_A }],
  });
  // A run whose log cannot be read is still listed, without a file, and does not stop the export.
  const summary = DiagnosticsProject.assert(
    JSON.parse(archive.get(`${FOLDER_A}/project.json`)!),
  );
  expect(summary.runs.map(({ runId, events }) => [runId, events])).toEqual([
    ["wfr_broken", null],
    ["wfr_failed", 1],
  ]);
  expect(summary.runs[1]).toMatchObject({
    status: "failed",
    endedAt: null,
    failureCode: "tool_failed",
  });
  expect(summary).toMatchObject({ spans: 1, auditEvents: 1 });
  const traces = JSON.parse(archive.get(`${FOLDER_A}/spans.json`)!);
  expect(traces.resourceSpans).toHaveLength(1);
  expect(traces.resourceSpans[0].scopeSpans).toHaveLength(1);
  const spans = traces.resourceSpans[0].scopeSpans[0].spans;
  expect(spans).toHaveLength(summary.spans);
  expect(spans[0]).toMatchObject({
    traceId: expect.stringMatching(/^[0-9a-f]{32}$/),
    spanId: expect.stringMatching(/^[0-9a-f]{16}$/),
    parentSpanId: expect.stringMatching(/^[0-9a-f]{16}$/),
    startTimeUnixNano: "100000000",
    endTimeUnixNano: "180000000",
    status: { code: 0 },
  });
  expect(spans[0].attributes).toEqual(
    expect.arrayContaining([
      { key: "apiKey", value: { stringValue: REDACTED } },
      { key: "launch.codename", value: { stringValue: REDACTED } },
      { key: "gen_ai.usage.input_tokens", value: { intValue: "123" } },
    ]),
  );
  expect(JSON.stringify(traces)).not.toContain("opaque-credential");
  expect(JSON.stringify(traces)).not.toContain("private-by-name");
});

test("a workspace's diagnostics hold every project the person reads", async () => {
  const response = await testApp(fakeStore()).request("/diagnostics/archive");

  expect(response.status).toBe(200);
  expect(response.headers.get("content-disposition")).toContain(
    "diagnostics-2026-04-02.zip",
  );
  const archive = await files(response);
  const manifest = DiagnosticsManifest.assert(
    JSON.parse(archive.get("manifest.json")!),
  );
  expect(manifest.scope).toBe("workspace");
  expect(manifest.projects).toEqual([
    { projectId: PROJECT_A, directory: FOLDER_A },
    { projectId: PROJECT_B, directory: FOLDER_B },
  ]);
  expect(archive.has(`${FOLDER_B}/project.json`)).toBe(true);
  for (const text of archive.values()) {
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(PRIVATE);
  }
});

test("a workspace's diagnostics hold only the projects asked for, without an id the person does not read", async () => {
  const response = await testApp(fakeStore()).request(
    `/diagnostics/archive?projectId=${PROJECT_B}&projectId=prj_unknown`,
  );

  expect(response.status).toBe(200);
  const archive = await files(response);
  expect(
    DiagnosticsManifest.assert(JSON.parse(archive.get("manifest.json")!))
      .projects,
  ).toEqual([{ projectId: PROJECT_B, directory: FOLDER_B }]);
  expect([...archive.keys()].sort()).toEqual([
    "manifest.json",
    `${FOLDER_B}/audit.json`,
    `${FOLDER_B}/project.json`,
    `${FOLDER_B}/spans.json`,
  ]);
});

test.each([
  ["Crème brûlée & Co.", `creme-brulee-co-${PROJECT_A}`],
  [
    "A very long project title that runs well past the forty characters kept",
    `a-very-long-project-title-that-runs-well-${PROJECT_A}`,
  ],
  ["日本語", PROJECT_A],
])("a project titled %s is exported as %s", async (title, slug) => {
  const store = fakeStore();
  store.project = async () => ({ title, privateValues: {} });
  const response = await testApp(store, projectActor(PROJECT_A)).request(
    `/projects/${PROJECT_A}/trace/archive`,
  );

  expect(response.headers.get("content-disposition")).toContain(
    `"${slug}-trace.zip"`,
  );
  const archive = await files(response);
  expect(archive.has(`projects/${slug}/project.json`)).toBe(true);
});

test("a workspace records a failed project and keeps another project's 150 audit events", async () => {
  const store = fakeStore();
  const events = Array.from({ length: 150 }, (_, index) => ({
    id: `evt_${index}`,
    eventType: "project.updated" as const,
    occurredAt: "2026-04-01T09:00:00.000000Z",
  }));
  store.audit = async (actor) => {
    if (actor.tenantId === projectActor(PROJECT_A).actor.tenantId)
      throw new Error(`unreadable ${TOKEN} ${PRIVATE}`);
    return events;
  };
  const log = spyOn(
    getLogger(["corbits-builder", "hub", "diagnostics"]),
    "error",
  ).mockImplementation(async () => {});
  try {
    const response = await testApp(store).request("/diagnostics/archive");
    expect(response.status).toBe(200);
    const archive = await files(response);
    const manifest = DiagnosticsManifest.assert(
      JSON.parse(archive.get("manifest.json")!),
    );
    expect(manifest.projects.map(({ projectId }) => projectId)).toEqual([
      PROJECT_A,
      PROJECT_B,
    ]);
    expect(
      JSON.parse(archive.get(`projects/${PROJECT_A}/error.json`)!),
    ).toEqual({
      error: diagnosticsWording.projectUnavailable,
    });
    expect(archive.has(`projects/${PROJECT_A}/project.json`)).toBe(false);
    expect(JSON.parse(archive.get(`${FOLDER_B}/audit.json`)!)).toEqual(events);
    expect(JSON.parse(archive.get(`${FOLDER_B}/project.json`)!)).toMatchObject({
      auditEvents: 150,
    });
    expect(log).toHaveBeenCalledWith(
      "Project unreadable for a diagnostics export",
      {
        projectId: PROJECT_A,
        errorType: "Error",
        errorLocations: [],
      },
    );
    for (const text of [...archive.values(), JSON.stringify(log.mock.calls)]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(PRIVATE);
    }
  } finally {
    log.mockRestore();
  }
});

test.each([
  TOKEN,
  PRIVATE,
  `Orders ${TOKEN}`,
  `Orders ${PRIVATE}`,
  "password=prefix,secret-tail",
  "",
  "   ",
])(
  "a sensitive or empty project title names the trace file and the folders by the project id alone: %s",
  async (title) => {
    const store = fakeStore();
    store.project = async () => ({
      title,
      privateValues: { "launch.codename": PRIVATE },
    });
    const trace = await testApp(store, projectActor(PROJECT_A)).request(
      `/projects/${PROJECT_A}/trace/archive`,
    );
    expect(trace.status).toBe(200);
    expect(trace.headers.get("content-disposition")).toContain(
      `"${PROJECT_A}-trace.zip"`,
    );
    const workspace = await testApp(store).request("/diagnostics/archive");
    expect(workspace.status).toBe(200);
    const traceFiles = await files(trace);
    const workspaceFiles = await files(workspace);
    expect(
      DiagnosticsManifest.assert(JSON.parse(traceFiles.get("manifest.json")!))
        .projects,
    ).toEqual([{ projectId: PROJECT_A, directory: `projects/${PROJECT_A}` }]);
    expect(
      DiagnosticsManifest.assert(
        JSON.parse(workspaceFiles.get("manifest.json")!),
      ).projects,
    ).toEqual([
      { projectId: PROJECT_A, directory: `projects/${PROJECT_A}` },
      { projectId: PROJECT_B, directory: `projects/${PROJECT_B}` },
    ]);
    for (const [path, text] of [...traceFiles, ...workspaceFiles]) {
      expect(`${path}: ${text}`).not.toContain(TOKEN);
      expect(`${path}: ${text}`).not.toContain(PRIVATE);
      expect(`${path}: ${text}`).not.toContain("secret-tail");
      expect(path).toMatch(
        new RegExp(`^(manifest\\.json|projects/(${PROJECT_A}|${PROJECT_B})/)`),
      );
    }
  },
);

test("a person who does not manage the workspace is refused its diagnostics", async () => {
  const response = await testApp(fakeStore({ manages: false })).request(
    "/diagnostics/archive",
  );

  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({
    code: "diagnostics_management_required",
  });
});

test("a project the person may not read is refused, with no archive", async () => {
  const response = await testApp(fakeStore(), projectActor(PROJECT_B)).request(
    `/projects/${PROJECT_A}/trace/archive`,
  );

  expect(response.status).toBe(403);
  expect(response.headers.get("content-type")).toContain("application/json");
});

test("an agent's token downloads neither export", async () => {
  const app = testApp(fakeStore(), {
    actor: projectActor(PROJECT_A).actor,
    kind: "agent",
  });

  for (const path of [
    "/diagnostics/archive",
    `/projects/${PROJECT_A}/trace/archive`,
  ]) {
    const response = await app.request(path);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "diagnostics_requires_user",
    });
  }
});

test("a query parameter and a malformed project id are refused", async () => {
  const app = testApp(fakeStore(), projectActor(PROJECT_A));

  const query = await app.request(
    `/projects/${PROJECT_A}/trace/archive?redact=false`,
  );
  expect(query.status).toBe(400);
  expect(await query.json()).toEqual({ code: "invalid_diagnostics_query" });

  for (const search of [
    "redact=false",
    "projectId=not%20an%20id",
    "projectId=",
  ]) {
    const workspace = await app.request(`/diagnostics/archive?${search}`);
    expect(workspace.status).toBe(400);
    expect(await workspace.json()).toEqual({
      code: "invalid_diagnostics_query",
    });
  }

  const id = await app.request("/projects/not%20an%20id/trace/archive");
  expect(id.status).toBe(400);
  expect(await id.json()).toEqual({ code: "invalid_project_id" });
});
