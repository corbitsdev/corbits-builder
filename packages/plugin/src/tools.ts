import { type, type Type } from "arktype";
import type { GateRequest } from "@corbits-builder/schemas/gate";
import type { RunHub } from "./run-hub.ts";

/** A credential a tool reaches through: an origin-pinned fetch, never the secret itself. */
export type HttpCredential = {
  readonly kind: "http";
  fetch(input: string | URL, init?: RequestInit): Promise<Response>;
};

/** Why an ssh credential refused or failed, each a code a caller branches on. */
export const SSH_CREDENTIAL_FAILURES = [
  "invalid_origin",
  "invalid_secret",
  "address_refused",
  "unreachable",
  "host_key_changed",
  "auth_failed",
  "timeout",
  "cancelled",
  "invalid_command",
] as const;
export type SshCredentialFailure = (typeof SSH_CREDENTIAL_FAILURES)[number];

/**
 * The one error an ssh credential throws. Its message is the failure code alone: a server's banner
 * or a key library's diagnostic can quote key material.
 */
export class SshCredentialError extends Error {
  readonly failure: SshCredentialFailure;
  constructor(failure: SshCredentialFailure) {
    super(`ssh credential: ${failure}`);
    this.name = "SshCredentialError";
    this.failure = failure;
  }
}

/** The failure an ssh credential's error names, or undefined for any other error. */
export function sshCredentialFailure(
  error: unknown,
): SshCredentialFailure | undefined {
  return error instanceof SshCredentialError ? error.failure : undefined;
}

/** A credential a tool reaches through: commands on one pinned host, never the key itself. */
export type SshCredential = {
  readonly kind: "ssh";
  /**
   * The pinned server: its host (an IPv6 literal without brackets), which a tool needs to reach
   * what the server serves to everyone, and the port it signs in on.
   */
  readonly address: { readonly host: string; readonly port: number };
  /** Throws SshCredentialError for a connection that failed or was refused. */
  exec(
    argv: readonly string[],
    options?: {
      readonly stdin?: string | Uint8Array;
      readonly timeoutMs?: number;
      readonly signal?: AbortSignal;
    },
  ): Promise<{
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
  }>;
};

/** What a tool's handler is given for one call. */
export interface ToolContext {
  readonly role: string;
  readonly call: { readonly id: string; readonly name: string };
  readonly signal: AbortSignal;
  readonly hub: RunHub;
  /** The tool's working folder; undefined for a role with no workspace. */
  readonly workspace: string | undefined;
  readonly credentials: {
    /** undefined: an optional handle nobody bound. */
    http(handle: string): Promise<HttpCredential | undefined>;
    ssh(handle: string): Promise<SshCredential | undefined>;
  };
}

/**
 * What a handler answers. A string is the result's text; `pending` holds the call on a gate whose
 * answer becomes the result.
 */
export type ToolResult =
  | string
  | {
      readonly content: string;
      readonly detail?: unknown;
      readonly isError?: true;
    }
  | { readonly pending: GateRequest };

/** A guard either lets the call run or holds it on a screen; refusals stay in the handler. */
export type GuardVerdict = "allow" | { readonly ask: GateRequest };

export interface PluginTool<In = unknown> {
  readonly name: string;
  readonly description: string;
  readonly input: Type<In>;
  /** A person approves each call unless a grant or the project's setting allows it. */
  readonly approval?: "ask";
  /** Asked before the call runs, from current state; may hold the call on a screen. Never refuses. */
  guard?(input: In, context: ToolContext): GuardVerdict | Promise<GuardVerdict>;
  // The handles of the plugin's credentials the tool resolves. Whether a run may start without one
  // is the manifest's to say.
  readonly credentials?: readonly string[];
  readonly workspace?: true;
  run(input: In, context: ToolContext): ToolResult | Promise<ToolResult>;
}

export const defineTool = <In>(tool: PluginTool<In>): PluginTool<In> => tool;

/**
 * The JSON Schema a tool's input is offered to the model and shown to a person as. A part JSON
 * Schema cannot say (a narrowing, a morph) is given as its base; the check before the handler
 * still applies it.
 */
export function inputSchemaOf(
  input: PluginTool["input"],
): Record<string, unknown> {
  const schema = input.toJsonSchema({
    dialect: null,
    fallback: (ctx) => ctx.base,
  }) as Record<string, unknown>;
  const root = inlinedRoot(schema);
  // arktype leaves properties off an object with none; strict providers want them named.
  return root.type === "object" && root.properties === undefined
    ? { ...root, properties: {} }
    : root;
}

const DEF_REF = /^#\/\$defs\/(.+)$/;

// A type built from aliases has arktype answer its root as a bare $ref into $defs. Providers read
// a tool's input as an object at the root, so the referenced definition is put there, and $defs
// stays beside it for the references inside it, the root's own among them.
function inlinedRoot(schema: Record<string, unknown>): Record<string, unknown> {
  const { $ref, $defs, ...rest } = schema;
  const name = typeof $ref === "string" ? DEF_REF.exec($ref)?.[1] : undefined;
  const defs = $defs as Record<string, Record<string, unknown>> | undefined;
  const root = name === undefined ? undefined : defs?.[name];
  if (root === undefined) return schema;
  return { ...rest, ...root, $defs: defs };
}

// The tools a plugin's agent brings beside the hub's, as its tools module's default export. Apart
// from index.ts, so an interface that reads manifests never loads a tool's handler code.
export type AgentTools = readonly PluginTool[];

type Field = string | number | boolean;

/**
 * What a fixed tool answers the agent: ok, or one of the plugin's fixed codes, each with a few
 * typed fields. It never passes on words from the service the tool works with.
 */
export type Outcome<Code extends string = string> =
  | ({ ok: true } & Record<string, Field>)
  | ({ ok: false; code: Code } & Record<string, Field>);

/** A failed outcome with its code and any typed fields. */
export const failed = <Code extends string>(
  code: Code,
  fields: Record<string, Field> = {},
): Outcome<Code> => ({ ok: false, code, ...fields });

// The code every fixed tool answers with when Builder itself failed it.
const UNAVAILABLE = JSON.stringify({ ok: false, code: "builder_unavailable" });

const NoInput = type({ "+": "reject" });

/** One tool of fixedTools: what the model reads of it, and what it does with the deps of the call. */
export type FixedTool<Deps> = {
  description: string;
  run(deps: Deps): Promise<Outcome>;
};

/**
 * A plugin's tools that take no input and answer with an Outcome as JSON, marked as an error when
 * not ok. Each tool's run gets the deps the plugin makes for the call. Anything a run throws is
 * answered with builder_unavailable alone, because a failure's message is Builder's or the
 * service's and not for the agent to read.
 */
export function fixedTools<Deps>(options: {
  readonly credentials: readonly string[];
  readonly tools: Readonly<Record<string, FixedTool<Deps>>>;
  deps(context: ToolContext): Deps;
}): AgentTools {
  return Object.entries(options.tools).map(([name, tool]) =>
    defineTool({
      name,
      description: tool.description,
      input: NoInput,
      credentials: options.credentials,
      run: async (_input, context) => {
        let outcome: Outcome;
        try {
          outcome = await tool.run(options.deps(context));
        } catch {
          return { content: UNAVAILABLE, isError: true };
        }
        const content = JSON.stringify(outcome);
        return outcome.ok ? content : { content, isError: true };
      },
    }),
  );
}
