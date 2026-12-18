// The ToolContext a tool's handler is given for one call: the hub for the run, its working folder,
// and its credentials as an origin-pinned fetch or a host-pinned exec, resolved on each use so a
// rotated credential is picked up mid-run.
import type { ToolUseContext } from "@corbits-builder/agent-runtime";
import {
  mediateHttp,
  mediateSsh,
} from "@corbits-builder/credential-vault/mediation";
import { getLogger } from "@corbits-builder/log";
import type { Role } from "@corbits-builder/plugin";
import { HubRefused } from "@corbits-builder/plugin/run-hub";
import type {
  PluginTool,
  ToolContext,
  ToolResult,
} from "@corbits-builder/plugin/tools";
import type { HubServices } from "../services.ts";
import { runAuthority, scopeOf, type RunAuthority } from "./run-authority.ts";
import { createRunHub } from "./run-hub.ts";
import { accessRefusal } from "./tools/refusal.ts";
import type { HostPorts, RunScope } from "./tools/ports.ts";

const log = getLogger(["corbits-builder", "hub", "tool-context"]);

/** What a tool's context reaches of the hub: the services, the tool ports and the SSH policy. */
export type ToolContextDeps = Pick<
  HubServices,
  "runs" | "access" | "delegation" | "credentials" | "workspaces"
> & {
  /** The hub features the host tools call beyond HubServices. */
  readonly host: HostPorts;
  /** Whether a server key may sign in to a loopback or private address, as the hub is set. */
  readonly ssh: { readonly allowPrivateAddresses: boolean };
};

/** The agent a director's tools serve: its role, and the credential handles it may run without. */
export type ToolAgent = {
  readonly role: string;
  readonly declared: Role | undefined;
  readonly optional: readonly string[];
};

export type ToolContexts = {
  /** AgentDirectorSpec.contextOf: the context of one call. */
  contextOf(use: ToolUseContext): ToolContext;
  /**
   * The tool as the director carries it: one that works in a folder is given its run's slot
   * workspace, and anything it throws is refused with a code rather than its message.
   */
  bound<In>(tool: PluginTool<In>): PluginTool<In>;
  /** The run a context was made for, as the hub acts on it. */
  scope(context: ToolContext): RunScope;
  /** What the context's run may do, read once per call. */
  authority(context: ToolContext): Promise<RunAuthority>;
};

type Made = {
  readonly run: ToolUseContext["run"];
  readonly scope: RunScope;
  authority(): Promise<RunAuthority>;
};

// A thrown message the model may read: a code such as builder_unavailable or credential_unbound.
const SAFE_CODE = /^[a-z0-9_:]+$/;

// Opening a slot is not repeated for each call: a role whose workspace is "run" empties the slot
// when its run opens it. A worker serves few runs at a time, so the oldest entries are dropped.
const MAX_OPENED = 1_000;

export function toolContexts(
  deps: ToolContextDeps,
  agent: ToolAgent,
): ToolContexts {
  const services = deps;
  const optional = new Set(agent.optional);
  // Each context belongs to one run; tools read it back to act on the run's project.
  const made = new WeakMap<ToolContext, Made>();
  const madeOf = (context: ToolContext): Made => {
    const found = made.get(context);
    if (found === undefined)
      throw new Error("a tool context this worker did not make");
    return found;
  };
  const opened = new Map<string, Promise<string | undefined>>();

  const workspaceOf = (run: ToolUseContext["run"]) => {
    let found = opened.get(run.runId);
    if (found === undefined) {
      found = (async () => {
        try {
          const row = await services.delegation.actionOf(run.runId);
          if (row === undefined) return undefined;
          const { directory } = await services.workspaces.open({
            runId: run.runId,
            projectId: row.projectId,
            role: row.role,
            slot: row.slot,
          });
          return directory;
        } catch (error) {
          // A slot that failed to open is opened again by the next call.
          opened.delete(run.runId);
          throw error;
        }
      })();
      opened.set(run.runId, found);
      if (opened.size > MAX_OPENED) {
        const [oldest] = opened.keys();
        if (oldest !== undefined) opened.delete(oldest);
      }
    }
    return found;
  };

  const material = async (
    use: ToolUseContext,
    handle: string,
  ): Promise<Awaited<ReturnType<HubServices["credentials"]["forRun"]>>> => {
    const found = await services.credentials.forRun(
      use.run,
      agent.role,
      handle,
      use.call.id,
    );
    if (found === undefined && !optional.has(handle))
      throw new Error("credential_unbound");
    return found;
  };

  const contextOf = (use: ToolUseContext): ToolContext => {
    const scope = scopeOf(services.access, use.run);
    let read: Promise<RunAuthority> | undefined;
    const authority = () =>
      (read ??= runAuthority(
        { delegation: services.delegation, values: deps.host.values },
        scope,
        agent.declared,
      ));
    const context: ToolContext = {
      role: agent.role,
      call: use.call,
      signal: use.signal,
      hub: createRunHub(deps, authority, use.signal),
      workspace: undefined,
      credentials: {
        http: async (handle) => {
          const found = await material(use, handle);
          if (found === undefined) return undefined;
          if (found.kind !== "http" && found.kind !== "http-header")
            throw new Error("credential_kind");
          return mediateHttp(found);
        },
        ssh: async (handle) => {
          const found = await material(use, handle);
          if (found === undefined) return undefined;
          if (found.kind !== "ssh") throw new Error("credential_kind");
          return mediateSsh(found, deps.ssh);
        },
      },
    };
    made.set(context, { run: use.run, scope, authority });
    return context;
  };

  const resolved = async (
    tool: PluginTool<never>,
    context: ToolContext,
  ): Promise<ToolContext> => {
    if (tool.workspace !== true) return context;
    const found = madeOf(context);
    const opened = { ...context, workspace: await workspaceOf(found.run) };
    made.set(opened, found);
    return opened;
  };

  const refused = (tool: string, error: unknown): ToolResult => {
    if (error instanceof HubRefused)
      return {
        content: error.refusal,
        isError: true,
        ...accessRefusal(error.cause),
      };
    const code =
      error instanceof Error && SAFE_CODE.test(error.message)
        ? error.message
        : "tool_call_refused";
    log.error("A tool call failed: {tool}", {
      tool,
      code,
      error: error instanceof Error ? error.name : typeof error,
    });
    return { content: code, isError: true };
  };

  return {
    contextOf,
    scope: (context) => madeOf(context).scope,
    authority: (context) => madeOf(context).authority(),
    bound: <In>(tool: PluginTool<In>): PluginTool<In> => {
      const { guard } = tool;
      return {
        ...tool,
        ...(guard === undefined
          ? {}
          : {
              guard: async (input: In, context: ToolContext) =>
                guard(
                  input,
                  await resolved(tool as PluginTool<never>, context),
                ),
            }),
        run: async (input, context) => {
          try {
            return await tool.run(
              input,
              await resolved(tool as PluginTool<never>, context),
            );
          } catch (error) {
            if (context.signal.aborted) throw error;
            return refused(tool.name, error);
          }
        },
      };
    },
  };
}
