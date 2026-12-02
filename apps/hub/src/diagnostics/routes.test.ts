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
import { ProjectError } from "../projects/errors.ts";
import { REDACTED } from "./redact.ts";
import { mountDiagnosticsRoutes } from "./routes.ts";
import {
  createDiagnosticsService,
  type DiagnosticsStore,
  type StoredRun,
} from "./service.ts";

const PROJECT_A = "prj_bakery";
const PROJECT_B = "prj_florist";
const FOLDER_A = `projects/bakery-orders-${PROJECT_A}`;
const FOLDER_B = `projects/florist-site-${PROJECT_B}`;
const TOKEN = "ghp_0123456789abcdefghijABCDEFGHIJ012345";
const PRIVATE = "bluebird-launch-codename";
// Everything the fixtures hold that no path, file or log line may carry.
const LEAKS = [
  TOKEN,
  PRIVATE,
  "opaque-credential",
  "private-by-name",
  "secret-tail",
];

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

function fakeStore(): DiagnosticsStore {
  const titles: Record<string, string> = {
    [PROJECT_A]: "Bakery orders",
    [PROJECT_B]: "Florist site",
  };
  return {
    now: () => new Date("2026-04-02T08:00:00.000Z"),
    async project(_actor, projectId) {
      return {
        title: titles[projectId]!,
        privateValues: { "launch.codename": PRIVATE },
      };
    },
    async workspaceProjects(actor) {
      return Object.keys(titles).map((projectId) => ({
        projectId,
        actor: { tenantId: `tnt_${projectId}`, principalId: actor.principalId },
      }));
    },
    async runs(actor) {
      if (actor.tenantId !== `tnt_${PROJECT_A}`) return [];
      return [
        run("wfr_broken"),
        run("wfr_failed", {
          status: "failed",
          endedAt: undefined,
          failureCode: "tool_failed",
          failureMessage: `push refused for ${TOKEN}`,
        }),
      ];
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

function request(store: DiagnosticsStore, search = "", kind = "user") {
  const app = new Hono<TenantEnv>();
  app.use("*", async (c, next) => {
    c.set("tenant", { id: "tnt_workspace" } as never);
    c.set("principal", { id: "prn_ada", kind } as never);
    c.set("user", { id: "usr_ada" } as never);
    await next();
  });
  mountDiagnosticsRoutes(app, createDiagnosticsService(store));
  return app.request(`/diagnostics/archive${search}`);
}

/** The archive's files by path, once none of them is shown to carry a secret. */
async function files(response: Response) {
  expect(response.status).toBe(200);
  const entries = await unzip(new Uint8Array(await response.arrayBuffer()));
  const archive = new Map(
    entries.map((entry) => [entry.path, new TextDecoder().decode(entry.data)]),
  );
  for (const [path, text] of archive)
    for (const leak of LEAKS) expect(`${path}: ${text}`).not.toContain(leak);
  return archive;
}

const manifestOf = (archive: Map<string, string>) =>
  DiagnosticsManifest.assert(JSON.parse(archive.get("manifest.json")!));

test("the export is a redacted zip of every project's run logs, spans and audit events", async () => {
  const response = await request(fakeStore());

  expect(response.headers.get("content-type")).toBe("application/zip");
  expect(response.headers.get("content-disposition")).toContain(
    "diagnostics-2026-04-02.zip",
  );
  expect(response.headers.get("cache-control")).toBe("no-store");
  const archive = await files(response);
  expect([...archive.keys()].sort()).toEqual([
    "manifest.json",
    `${FOLDER_A}/audit.json`,
    `${FOLDER_A}/project.json`,
    `${FOLDER_A}/runs/wfr_failed.jsonl`,
    `${FOLDER_A}/spans.json`,
    `${FOLDER_B}/audit.json`,
    `${FOLDER_B}/project.json`,
    `${FOLDER_B}/spans.json`,
  ]);
  expect(manifestOf(archive)).toEqual({
    format: "corbits-builder.diagnostics",
    version: 1,
    exportedAt: "2026-04-02T08:00:00.000Z",
    redaction: "credentials_and_private_values_removed",
    projects: [
      { projectId: PROJECT_A, directory: FOLDER_A },
      { projectId: PROJECT_B, directory: FOLDER_B },
    ],
  });
  // A run whose log cannot be read is still listed, without a file, and does not stop the export.
  const summary = DiagnosticsProject.assert(
    JSON.parse(archive.get(`${FOLDER_A}/project.json`)!),
  );
  expect(summary).toMatchObject({
    spans: 1,
    auditEvents: 1,
    runs: [
      { runId: "wfr_broken", events: null },
      {
        runId: "wfr_failed",
        events: 1,
        status: "failed",
        endedAt: null,
        failureCode: "tool_failed",
      },
    ],
  });
  expect(JSON.parse(archive.get(`${FOLDER_A}/runs/wfr_failed.jsonl`)!)).toEqual(
    {
      seq: 1,
      type: "StepFailed",
      body: {
        headers: { Authorization: REDACTED },
        error: `git push https://${REDACTED}@github.com/acme/app failed for ${REDACTED}`,
      },
    },
  );
  expect(JSON.parse(archive.get(`${FOLDER_A}/audit.json`)!)).toEqual([
    {
      id: "evt_1",
      eventType: "project.created",
      occurredAt: "2026-04-01T09:00:00.000000Z",
    },
  ]);
  const traces = JSON.parse(archive.get(`${FOLDER_A}/spans.json`)!);
  const [span] = traces.resourceSpans[0].scopeSpans[0].spans;
  expect(span).toMatchObject({
    traceId: expect.stringMatching(/^[0-9a-f]{32}$/),
    spanId: expect.stringMatching(/^[0-9a-f]{16}$/),
    parentSpanId: expect.stringMatching(/^[0-9a-f]{16}$/),
    startTimeUnixNano: "100000000",
    endTimeUnixNano: "180000000",
  });
  expect(span.attributes).toEqual(
    expect.arrayContaining([
      { key: "apiKey", value: { stringValue: REDACTED } },
      { key: "launch.codename", value: { stringValue: REDACTED } },
      { key: "gen_ai.usage.input_tokens", value: { intValue: "123" } },
    ]),
  );
});

test("the export holds only the projects asked for, without an id the person does not read", async () => {
  const archive = await files(
    await request(fakeStore(), `?projectId=${PROJECT_B}&projectId=prj_unknown`),
  );

  expect(manifestOf(archive).projects).toEqual([
    { projectId: PROJECT_B, directory: FOLDER_B },
  ]);
  expect([...archive.keys()].every((path) => !path.includes(PROJECT_A))).toBe(
    true,
  );
});

test.each([
  ["Crème brûlée & Co.", `creme-brulee-co-${PROJECT_A}`],
  [
    "A very long project title that runs well past the forty characters kept",
    `a-very-long-project-title-that-runs-well-${PROJECT_A}`,
  ],
  // A title with nothing a folder name keeps, or with anything redacted, leaves the id alone.
  ["日本語", PROJECT_A],
  ["   ", PROJECT_A],
  [`Orders ${TOKEN}`, PROJECT_A],
  [`Orders ${PRIVATE}`, PROJECT_A],
  ["password=prefix,secret-tail", PROJECT_A],
])("a project titled %s is filed under %s", async (title, folder) => {
  const store = fakeStore();
  store.project = async () => ({
    title,
    privateValues: { "launch.codename": PRIVATE },
  });

  const archive = await files(await request(store, `?projectId=${PROJECT_A}`));

  expect(manifestOf(archive).projects).toEqual([
    { projectId: PROJECT_A, directory: `projects/${folder}` },
  ]);
  expect(archive.has(`projects/${folder}/project.json`)).toBe(true);
});

test("a project that cannot be read is recorded, and neither stops the export nor leaks into the log", async () => {
  const store = fakeStore();
  const audit = store.audit;
  store.audit = async (actor, projectId) => {
    if (projectId === PROJECT_A)
      throw new Error(`unreadable ${TOKEN} ${PRIVATE}`);
    return audit(actor, projectId);
  };
  const log = spyOn(
    getLogger(["corbits-builder", "hub", "diagnostics"]),
    "error",
  ).mockImplementation(async () => {});
  try {
    const archive = await files(await request(store));

    expect(manifestOf(archive).projects).toEqual([
      { projectId: PROJECT_A, directory: `projects/${PROJECT_A}` },
      { projectId: PROJECT_B, directory: FOLDER_B },
    ]);
    expect(
      [...archive.keys()].filter((path) => path.includes(PROJECT_A)),
    ).toEqual([`projects/${PROJECT_A}/error.json`]);
    expect(
      JSON.parse(archive.get(`projects/${PROJECT_A}/error.json`)!),
    ).toEqual({ error: diagnosticsWording.projectUnavailable });
    expect(archive.has(`${FOLDER_B}/project.json`)).toBe(true);
    expect(log).toHaveBeenCalledWith(
      "Project unreadable for a diagnostics export",
      { projectId: PROJECT_A, errorType: "Error", errorLocations: [] },
    );
    for (const leak of LEAKS)
      expect(JSON.stringify(log.mock.calls)).not.toContain(leak);
  } finally {
    log.mockRestore();
  }
});

test.each([
  ["an agent's token", "", "agent", 403, "diagnostics_requires_user"],
  [
    "a person who does not manage the workspace",
    "",
    "user",
    403,
    "diagnostics_management_required",
  ],
  ["an unknown parameter", "?redact=false", "user", 400, undefined],
  [
    "a malformed project id",
    "?projectId=not%20an%20id",
    "user",
    400,
    undefined,
  ],
  ["an empty project id", "?projectId=", "user", 400, undefined],
])(
  "%s is refused, with no archive",
  async (_name, search, kind, status, code = "invalid_diagnostics_query") => {
    const store = fakeStore();
    if (code === "diagnostics_management_required")
      store.workspaceProjects = async () => {
        throw new ProjectError(403, code);
      };

    const response = await request(store, search, kind);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ code });
  },
);
