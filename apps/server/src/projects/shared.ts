import { createHash } from "node:crypto";
import { basename, extname } from "node:path";
import type { BuilderAgent, Model, TokenUsage } from "@corbits-builder/ai";
import { type } from "arktype";
import type { Access, Core } from "../core/runtime.ts";
import type { WorkOrigin, Working } from "@corbits-builder/plugin";
import type { PlanViewStep } from "@corbits-builder/schemas/plan";
import type { Forwarder } from "../credentials/forward.ts";
import type { SerialQueue } from "../db/serial-queue.ts";
import type { Catalog } from "../plugins/catalog.ts";
import type { Preview } from "@corbits-builder/isolation/preview-runner";
import type { Target, TargetOptions } from "@corbits-builder/isolation/target";
import type { HostTool, ToolResult } from "@corbits-builder/isolation/tools";
import type { PluginAccess } from "../settings/settings.ts";
import type { Cards, factsOf, listedArtifacts } from "./plan.ts";
import type { Project, RunRecord } from "./project.ts";

export type ProjectName =
  | { state: "named"; title: string }
  | { state: "unnamed"; set: (title: string) => Promise<void> };

export type SessionOptions = {
  dataDirectory: string;
  model: Model;
  // The model as Settings has it now, read before each call while the project stays open.
  savedModel?: () => Promise<Model | undefined>;
  access: PluginAccess;
  tenantId: string;
  userId?: string;
  // Sends an agent's requests on with its plugin's credentials, so no secret enters a sandbox.
  forwarder: Forwarder;
  coreAccess?: Access;
  coreDbPath?: string;
  core?: Core;
  /**
   * A folder of the person's that the project works in. `path` names it each time it is read, and
   * throws `app_folder_unavailable` once it is gone. `isolation` is how its coder runs, as the
   * project's record has it when it is called.
   */
  appFolder?: { path: () => string; isolation: () => "sandbox" | "none" };
  /** Whether Builder has just made `appFolder`, so this open puts the saved app into it. */
  restoreApp?: boolean;
  /** The project's name as its record has it when it is called. */
  projectName: () => ProjectName;
};

export type Live = {
  record: RunRecord;
  agent: BuilderAgent;
  close(): Promise<void>;
};

/** The Session surface read by session/* helpers without importing session.ts. */
export type SessionContext = {
  readonly project: Project;
  readonly options: SessionOptions;
  readonly model: Model;
  refreshModel(): Promise<Model>;
  readonly actingUserId: string | undefined;
  readonly core: Core;
  readonly live: Map<string, Live>;
  readonly catalog: Catalog;
  readonly appFolder: string;
  readonly worksInPlace: boolean;
  readonly coordinatorWorkspace: string;
  readonly coordinatorTarget: Target;
  readonly preview: Preview;
  readonly previewTool: HostTool;
  readonly isClosed: boolean;
  readonly isStopping: boolean;
  readonly stopEpoch: number;
  /** Hands out a removal's actions one at a time, so two asks at once never get the same one. */
  readonly handingOut: SerialQueue;
  waitStopped(): Promise<void>;
  linkAgent(runId: string, workspace: string): Promise<void>;
  sandbox(
    root: string,
    tools: readonly HostTool[] | (() => readonly HostTool[]),
    workspace?: string,
    reach?: Pick<TargetOptions, "writable" | "readable" | "allowLocalPorts">,
  ): Promise<{ target: Target; close: () => Promise<void> }>;
  note(
    text: string,
    wakes?: boolean,
    origins?: readonly WorkOrigin[],
    expectedEpoch?: number,
  ): Promise<void>;
  withHandoff<T>(
    origins: readonly WorkOrigin[] | undefined,
    fn: () => Promise<T>,
  ): Promise<T>;
  listed(): ReturnType<typeof listedArtifacts>;
  facts(): ReturnType<typeof factsOf>;
  planSteps(cards?: Cards): PlanViewStep[];
  cards(): Cards;
  values(
    names: readonly string[],
    options?: { includePrivate?: boolean },
  ): Record<string, unknown>;
  isPrivateValue(name: string): boolean;
  working(): Working[];
  stopRun(runId: string, options?: { notify?: boolean }): Promise<void>;
  run(runId: string): RunRecord;
  inApp(run: RunRecord): boolean;
  activeAppWriter(): string | undefined;
  acquireAppWriter(runId: string, label: string): string | undefined;
  releaseAppWriter(runId: string): void;
  renewAppWriterSignal(runId: string): AbortSignal;
  workspaceOf(run: RunRecord): string;
  usageOf(key: string): Promise<TokenUsage>;
  coreRunIdOf(key: string): string | undefined;
  recordCoreRunId(key: string, coreRunId: string): Promise<void>;
};

// Where the coordinator reads each agent's workspace, read-only.
export const AGENTS_FOLDER = "agents";

// The one word the coordinator reads for each status.
export const STATUS_WORD: Record<RunRecord["status"], string> = {
  running: "running",
  paused: "paused",
  completed: "done",
  failed: "failed",
  cancelled: "stopped",
};

/** Whether a start or a turn failed because it was stopped, not because its work went wrong. */
export function isStopAbort(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    (cause.message === "session_stopping" || cause.message === "session_closed")
  );
}

export const PlainRecord = type
  .Record("string", "unknown")
  .narrow((value) => !Array.isArray(value));

export const json = (value: unknown) => JSON.stringify(value, null, 1);
export const now = () => new Date().toISOString();
export const newId = (prefix: string) =>
  `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
export const refused = (content: string): ToolResult => ({
  content,
  isError: true,
});

export function need<T>(value: T | undefined | null): T {
  if (value === undefined || value === null)
    throw new Error("not available for this run");
  return value;
}

// A material is its text, or a base64 data: URL of its bytes when it is not text.
export function materialBytes(content: string): Uint8Array<ArrayBuffer> {
  if (!content.startsWith("data:")) return Buffer.from(content);
  const comma = content.indexOf(",");
  if (comma === -1 || !content.slice(0, comma).endsWith(";base64"))
    return Buffer.from(content);
  return Buffer.from(content.slice(comma + 1), "base64");
}

export function materialName(name: string): string {
  const base = basename(name.replace(/\\/g, "/")).normalize("NFC");
  const normalized = base
    .replace(/[^\p{L}\p{N}\p{M}._-]+/gu, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/\.+$/u, "")
    .normalize("NFC");
  if (normalized === "" || normalized === "." || normalized === "..")
    return "file";
  const ext = extname(normalized);
  const stem = ext ? normalized.slice(0, -ext.length) : normalized;
  const cleanExt = ext === "." ? "" : ext;
  if (/[\p{L}\p{N}]/u.test(stem)) return `${stem}${cleanExt}`;
  const hash = createHash("sha256").update(base).digest("hex").slice(0, 8);
  return `file-${hash}${cleanExt}`;
}

export function attachment(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export const isDigits = (text: string) => /^\d+$/.test(text);
