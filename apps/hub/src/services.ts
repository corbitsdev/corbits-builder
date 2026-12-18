// The hub's services, as one object the routes and the worker folder are given. Composition builds
// it in app.ts; every feature reaches runs through `runs` and everything else through its member,
// so a tool handler calls a hub service as a function rather than over HTTP.
import type { RunRef, SpawnRequest } from "@corbits-builder/agent-runtime";
import type { CredentialMaterial } from "@corbits-builder/credential-vault";
import type { ProviderBinding } from "@corbits-builder/inference-providers";
import type {
  Actor,
  Attachment,
  RunControl,
  RunFailure,
  RunStatus,
} from "@corbits-builder/run-control";
import type { InferenceDeltaSink } from "@corbits-builder/worker-host";
import type { Database } from "./db/index.ts";

export interface HubServices {
  readonly db: Database;
  readonly runs: RunControl;
  readonly dataDir: string;
  readonly access: {
    /** The Actor for RunControl: the person, scoped to the tenant's labels. */
    actorFor(
      userId: string,
      tenantId: string,
      options?: { erase?: true },
    ): Promise<Actor>;
    /** The Actor a run's own tool calls act as: the run's principal, scoped to its project. */
    actorForRun(run: {
      runId: string;
      principal?: string;
      labels: Readonly<Record<string, string>>;
    }): Actor;
    authorizeProject(
      userId: string,
      projectId: string,
      action: "read" | "write" | "manage",
    ): Promise<boolean>;
  };
  readonly coordinators: {
    active(projectId: string): Promise<{ runId: string } | undefined>;
    /** Whether the run is a coordinator of the project that the project moved on from. */
    replaced(projectId: string, runId: string): Promise<boolean>;
    /**
     * Starts or rotates the project's coordinator run; idempotent per project. A run it starts opens
     * on `firstMessage` and its attachments.
     */
    ensure(
      actor: Actor,
      projectId: string,
      firstMessage?: string,
      attachments?: readonly Attachment[],
    ): Promise<{ runId: string; started: boolean }>;
    history(
      projectId: string,
    ): Promise<readonly { runId: string; startedAt: Date }[]>;
    /**
     * A person's message to the project's coordinator, with the plugin hint: it opens the
     * coordinator's run when Core has not started one, and goes to the live run otherwise.
     */
    message(
      actor: Actor,
      projectId: string,
      content: string,
      attachments?: readonly Attachment[],
    ): Promise<{ runId: string; messageId: string; started: boolean }>;
    /**
     * A note to the project's coordinator as the actor, unchanged: it opens the coordinator's run
     * when Core has not started one, and goes to the live run otherwise.
     */
    note(
      actor: Actor,
      projectId: string,
      content: string,
      attachments?: readonly Attachment[],
    ): Promise<void>;
    /**
     * A note from the hub itself, spoken for the person the coordinator's runs work for; dropped
     * while no coordinator run has started.
     */
    hubNote(
      projectId: string,
      content: string,
      attachments?: readonly Attachment[],
    ): Promise<void>;
    /** The project a coordinator run belongs to, whether or not Core has started it yet. */
    projectOf(runId: string): Promise<string | undefined>;
    /** Closes the project's open row, so the next ensure opens a fresh one. */
    release(projectId: string): Promise<void>;
  };
  readonly delegation: {
    /** Slot check, child run id, run_action upsert. Throws the starter's `busy` error when the slot is taken. */
    admit(request: AdmitRequest): Promise<SpawnRequest>;
    /** The coordinator's runs joined to Core; a row Core does not know is `not-started`. */
    runs(actor: Actor, projectId: string): Promise<readonly DelegatedRun[]>;
    stop(
      actor: Actor,
      projectId: string,
      runId: string,
      reason: string,
    ): Promise<void>;
    actionOf(runId: string): Promise<RunAction | undefined>;
  };
  readonly credentials: {
    /** Checks the run's role declares the handle, resolves `plugin.<handle>` up the tenant chain, audits the use. */
    forRun(
      run: RunRef,
      role: string,
      handle: string,
      callId: string,
    ): Promise<CredentialMaterial | undefined>;
  };
  readonly models: {
    /** Provider, model, key and limits for a source in a project, from the project's and person's settings. */
    bind(
      projectId: string,
      principal: string | undefined,
      sourceId: string,
    ): Promise<ProviderBinding>;
  };
  readonly workspaces: WorkspaceHost;
  /** Where a model call's live output goes; the hub fans it out to the people streaming the run. */
  readonly deltas: InferenceDeltaSink;
  readonly approvals: {
    /** True when a tool_grant row or the project's "agent decides approvals" setting allows the call. */
    standing(runId: string, projectId: string, tool: string): Promise<boolean>;
    grantAlways(runId: string, tool: string, userId: string): Promise<void>;
  };
}

export type AdmitRequest = {
  readonly parentRunId: string;
  readonly callId: string;
  readonly projectId: string;
  readonly plugin: string;
  readonly action: string;
  readonly agent: string;
  readonly role: string;
  readonly slot: string;
  readonly planStep?: string;
  readonly concept?: string;
  /** For a concept: how many concepts of the role may be at work at once, this one counted. */
  readonly conceptsAtMost?: number;
  readonly assignment: string;
  readonly resume: boolean;
  readonly kept?: {
    record?: unknown;
    values?: Readonly<Record<string, unknown>>;
  };
  readonly presents?: readonly string[];
};

export type RunAction = {
  runId: string;
  projectId: string;
  parentRunId: string;
  plugin: string;
  action: string;
  role: string;
  slot: string;
  planStep: string | null;
  concept: string | null;
  record: unknown;
  createdAt: Date;
};
export type DelegatedRun = RunAction & {
  status: RunStatus | "not-started";
  blocked: boolean;
  failure?: RunFailure;
};

export interface WorkspaceHost {
  /** Opens the slot's workspace for a run: creates it, or re-materialises it from the app repository unless its last run closed it saved, and always when the role's workspace is "run". */
  open(run: {
    runId: string;
    projectId: string;
    role: string;
    slot: string;
  }): Promise<{ directory: string; home: string }>;
  /** Marks the slot saved when the run ended with its work in the app repository; stops the slot's sandbox child. */
  close(
    run: { runId: string; projectId: string; slot: string },
    outcome: { saved: boolean },
  ): Promise<void>;
  directoryOf(projectId: string, slot: string): string;
  /** Closes the project's open slots and deletes their workspaces; its app repository stays. */
  remove(projectId: string): Promise<void>;
}
