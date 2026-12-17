import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import type {
  ProjectDiagnostics,
  WorkspaceDiagnostics,
} from "@corbits-builder/schemas/diagnostics";
import { wording } from "../../config.ts";
import type { DiagnosticLogSnapshot } from "../../lib/diagnostic-log.ts";
import {
  buildDiagnosticSummary,
  type DiagnosticsInput,
} from "../../lib/diagnostics.ts";
import { FeedbackDialogView } from "./feedback-dialog.view.tsx";

const copy = wording.feedback;
const openedAt = "2026-12-17T10:42:05.000Z";

const workspace: WorkspaceDiagnostics = {
  capturedAt: openedAt,
  tenantId: "tenant_8fk2",
  build: {
    serverVersion: "0.31.0",
    commit: "79a83b0a4c2e91d0b7f3a6e5d4c3b2a1f0e9d8c7",
    committedAt: "2026-12-16T18:20:11+00:00",
    startedAt: "2026-12-17T09:01:44.000Z",
    coreVersion: "0.47.0",
    bunVersion: "1.3.4",
    os: { platform: "darwin", release: "27.0.0", arch: "arm64" },
    mode: "single-user",
  },
  plugins: [
    { handle: "coder", version: "0.31.0", enabled: true },
    { handle: "designer", version: "0.31.0", enabled: true },
    { handle: "cloudflare", version: "0.31.0", enabled: false },
  ],
  configuration: {
    profile: "balanced",
    roles: [
      {
        role: "coordinator",
        tier: "frontier",
        provider: "anthropic",
        model: "claude-opus-5-5",
        effort: "high",
      },
    ],
    isolation: "seatbelt",
    credentials: [
      { name: "model:anthropic", set: true },
      { name: "plugin:cloudflare", set: false },
    ],
    userSecrets: 2,
  },
  serverErrors: [],
};

const project: ProjectDiagnostics = {
  ...workspace,
  project: {
    projectId: "prj_bakery",
    status: "building",
    coordinatorRunId: "run_coord_1",
    openQuestions: ["q_brand_colours"],
    valuesSet: ["publish.domain"],
    runs: [
      {
        runId: "run_coord_1",
        director: "coordinator",
        phase: "waiting_on_gate",
        openGates: [
          {
            gateId: "gate_41",
            type: "screen",
            openedAt: "2026-12-17T10:40:12.000Z",
          },
        ],
        lastEvent: {
          seq: 412,
          at: "2026-12-17T10:40:12.000Z",
          kind: "gate.opened",
        },
        inferences: 23,
        usage: {
          input: 81_200,
          output: 9_400,
          cacheRead: 220_000,
          cacheWrite: 0,
          thinking: 0,
        },
        compactions: 1,
        lastCompactionSeq: 288,
        modelErrors: 0,
        shellCalls: 31,
        failedShellCalls: 2,
      },
      {
        runId: "run_child_7",
        director: "coder",
        agent: {
          runId: "agent_7",
          plugin: "coder",
          action: "build",
          role: "builder",
          status: "running",
        },
        phase: "inferring",
        openGates: [],
        lastEvent: {
          seq: 96,
          at: "2026-12-17T10:38:50.000Z",
          kind: "intent.inference.complete",
        },
        inferences: 14,
        usage: {
          input: 40_100,
          output: 6_020,
          cacheRead: 90_000,
          cacheWrite: 0,
          thinking: 0,
        },
        compactions: 0,
        modelErrors: 1,
        lastModelError: {
          seq: 71,
          at: "2026-12-17T10:31:02.000Z",
          message: "Too many requests",
          code: "rate-limited",
        },
        shellCalls: 19,
        failedShellCalls: 3,
      },
    ],
  },
};

const quietLog: DiagnosticLogSnapshot = {
  errors: [],
  failedRequests: [],
  streams: [],
};

const noisyLog: DiagnosticLogSnapshot = {
  errors: [
    {
      at: "2026-12-17T10:39:58.000Z",
      kind: "rejection",
      message:
        "TypeError: Cannot read properties of undefined (reading 'steps')",
    },
  ],
  failedRequests: [
    {
      at: "2026-12-17T10:39:57.000Z",
      method: "POST",
      path: "/api/tenants/tenant_8fk2/projects/prj_bakery/answers",
      status: 409,
      code: "gate_closed",
    },
  ],
  streams: [
    {
      projectId: "prj_bakery",
      connected: true,
      lastEventId: 412,
      reconnects: 3,
      since: "2026-12-17T10:36:20.000Z",
    },
  ],
};

const client: DiagnosticsInput["client"] = {
  version: "0.31.0",
  commit: "79a83b0a4c2e91d0b7f3a6e5d4c3b2a1f0e9d8c7",
  builtAt: "2026-12-17T08:55:00.000Z",
  path: "/projects/prj_bakery",
  platform: "MacIntel",
  browser:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
};

const report = {
  openedAt,
  expected: "The coder to finish the menu page",
  happened: "It stopped after the first file with no message",
};

const summaryOf = (input: Omit<DiagnosticsInput, "client" | "report">) =>
  buildDiagnosticSummary({ client, report, ...input });

const meta = {
  title: "Components/FeedbackDialog",
  component: FeedbackDialogView,
  args: {
    open: true,
    onOpenChange: fn(),
    openedAt,
    expected: report.expected,
    happened: report.happened,
    onExpectedChange: fn(),
    onHappenedChange: fn(),
    summary: summaryOf({
      server: { state: "read", diagnostics: workspace },
      log: quietLog,
    }),
    server: "read",
    recentErrors: 0,
    copied: false,
    copyFailed: false,
    onCopy: fn(),
    bundling: false,
    bundleFailed: false,
    bundleDenied: false,
    onDownload: fn(),
  },
} satisfies Meta<typeof FeedbackDialogView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Opened from the workspace. */
export const Workspace: Story = {
  play: async ({ args, canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await expect(page.getByText(copy.bundleNote)).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: copy.bundle }));
    await expect(args.onDownload).toHaveBeenCalledTimes(1);
    await userEvent.click(page.getByRole("button", { name: copy.copy }));
    await expect(args.onCopy).toHaveBeenCalledTimes(1);
  },
};

/** Opened inside a project: its runs are in the details. */
export const Project: Story = {
  args: {
    summary: summaryOf({
      server: { state: "read", diagnostics: project },
      log: quietLog,
      projectId: "prj_bakery",
    }),
  },
};

export const WithRecentErrors: Story = {
  args: {
    summary: summaryOf({
      server: {
        state: "read",
        diagnostics: {
          ...project,
          serverErrors: [
            {
              at: "2026-12-17T10:39:57.000Z",
              message: "SqliteError: database is locked",
              method: "POST",
              path: "/api/tenants/tenant_8fk2/projects/prj_bakery/answers",
              status: 500,
            },
          ],
        },
      },
      log: noisyLog,
      projectId: "prj_bakery",
    }),
    recentErrors: 3,
  },
};

export const ReadingServer: Story = {
  args: {
    summary: summaryOf({ server: { state: "reading" }, log: quietLog }),
    server: "reading",
  },
};

export const ServerUnreadable: Story = {
  args: {
    summary: summaryOf({
      server: { state: "failed", reason: "HTTP 502" },
      log: noisyLog,
    }),
    server: "failed",
  },
};

export const Copied: Story = { args: { copied: true } };

export const CopyFailed: Story = { args: { copyFailed: true } };

export const BundleDownloading: Story = {
  args: { ...Project.args, bundling: true },
};

export const BundleFailed: Story = {
  args: { ...Project.args, bundleFailed: true },
};

/** Opened by a member, who may not change the workspace and so may not pack its bundle. */
export const Member: Story = {
  args: { bundleDenied: true },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await expect(
      page.getByRole("button", { name: copy.bundle }),
    ).toBeDisabled();
    await expect(page.getByText(copy.bundleDenied)).toBeInTheDocument();
  },
};
