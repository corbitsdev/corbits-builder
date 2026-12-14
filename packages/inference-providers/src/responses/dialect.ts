// How each backend that speaks the OpenAI Responses protocol bends it: its path, headers, system
// prompt placement and the request fields it refuses. Re-expressed from @corbits/openai-responses
// 0.2.4, @corbits/codex-provider 0.1.5 and @corbits/xai-provider 0.1.6 (LGPL-2.1, used under
// GPL-2.0 as section 3 of that licence permits).
import type { Effort, ProviderBinding } from "../types.ts";

export type ResponsesKind = Extract<
  ProviderBinding["kind"],
  "openai-responses" | "codex" | "xai"
>;

export type Dialect = {
  /** Starts every failure message. */
  readonly provider: string;
  readonly baseUrl: string;
  readonly path: string;
  readonly headers: (
    model: string,
    sessionId: string | undefined,
  ) => Record<string, string>;
  readonly system: {
    readonly role: "system" | "developer";
    readonly shape: "string" | "parts";
  };
  readonly wrapSystemPrompt: (prompt: string) => string;
  /** `flat` sends text-only content as a plain string, for a backend that refuses typed parts. */
  readonly contentShape: "typed" | "flat";
  readonly parallelToolCalls: boolean | undefined;
  readonly maxOutputTokens: boolean;
  readonly temperature: boolean;
  /** Function tools without `strict` count as strict on OpenAI, which invents values for optional fields. */
  readonly lenientTools: boolean;
  readonly reasoningSummary: "auto" | "detailed" | undefined;
  readonly effort: (
    model: string,
    effort: Effort | undefined,
  ) => string | undefined;
  /** Offers the tools as one script tool, as the Codex CLI's models are trained to call them. */
  readonly codeMode: boolean;
};

const identity = (prompt: string): string => prompt;

// Each model's top level is its own; only the endpoint can name it.
function topEffort(top: string) {
  return (_model: string, effort: Effort | undefined): string | undefined =>
    effort === "max" ? top : effort;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

const OPENAI_BASE_URL = "https://api.openai.com/v1";

function openaiResponses(binding: ProviderBinding): Dialect {
  const baseUrl = binding.baseUrl ?? OPENAI_BASE_URL;
  // The xAI API serves the same protocol with "xhigh" as its top effort.
  const xai = hostOf(baseUrl) === "api.x.ai";
  return {
    provider: xai ? "xai-api" : "openai",
    baseUrl,
    path: "/responses",
    headers: () => ({}),
    system: { role: "system", shape: "string" },
    wrapSystemPrompt: identity,
    contentShape: "typed",
    parallelToolCalls: undefined,
    maxOutputTokens: true,
    temperature: true,
    lenientTools: true,
    reasoningSummary: undefined,
    effort: topEffort(xai ? "xhigh" : "max"),
    codeMode: false,
  };
}

// The identity a Codex bridge message names; the Codex backend wants a host's prompt wrapped in
// it so the model reconciles Codex's own tool names with the host's.
const CODEX_PRODUCT = "Builder";
const CODEX_ENVIRONMENT_TAG = "builder_environment";
const CODEX_ORIGINATOR = "codex_cli_rs";

function codexBridge(prompt: string): string {
  const tag = CODEX_ENVIRONMENT_TAG;
  return `<${tag} priority="0">
${CODEX_PRODUCT} is the harness, not the Codex CLI. The Codex tools named above (apply_patch, update_plan, shell) proxy onto ${CODEX_PRODUCT}'s native tools with the same permissions — prefer whichever name appears in the current tool list. These operating instructions are authoritative where they differ from the base instructions:

${prompt}
</${tag}>`;
}

// The highest level each model lists in the Codex CLI's catalog (openai/codex@b1e72963c3,
// codex-rs/models-manager/models.json); a model missing here sends "high" for "max".
const CODEX_TOP_EFFORT: Readonly<Record<string, string>> = {
  "gpt-6.1-sol": "max",
  "gpt-6-astra": "max",
  "gpt-6-sol": "max",
  "gpt-6-luna": "max",
  "gpt-5.6-sol": "max",
  "gpt-5.6-terra": "max",
  "gpt-5.6-luna": "max",
  "gpt-5.5": "xhigh",
};

function codex(binding: ProviderBinding): Dialect {
  const { credential } = binding;
  const accountId =
    credential.type === "bearer" ? credential.accountId : undefined;
  return {
    provider: "codex",
    baseUrl: binding.baseUrl ?? "https://chatgpt.com/backend-api",
    path: "/codex/responses",
    headers: (_model, sessionId) => ({
      "openai-beta": "responses=experimental",
      originator: CODEX_ORIGINATOR,
      ...(accountId === undefined ? {} : { "chatgpt-account-id": accountId }),
      ...(sessionId === undefined ? {} : { session_id: sessionId }),
    }),
    system: { role: "developer", shape: "parts" },
    wrapSystemPrompt: codexBridge,
    contentShape: "typed",
    // The Codex CLI sends false; Builder's agents issue independent calls together.
    parallelToolCalls: true,
    // The backend refuses both fields.
    maxOutputTokens: false,
    temperature: false,
    lenientTools: false,
    // The backend refuses `summary: "auto"` for some model families, and the CLI sends none.
    reasoningSummary: undefined,
    effort: (model, effort) =>
      effort === "max" ? (CODEX_TOP_EFFORT[model] ?? "high") : effort,
    codeMode: true,
  };
}

// The grok CLI's own identity; the proxy version-gates `x-grok-client-version` and answers 426
// below its floor.
const XAI_CLIENT_VERSION = "1.0.70";

function xai(binding: ProviderBinding): Dialect {
  const { credential } = binding;
  const userId =
    credential.type === "bearer" ? credential.accountId : undefined;
  return {
    provider: "xai",
    baseUrl: binding.baseUrl ?? "https://cli-chat-proxy.grok.com/v1",
    path: "/responses",
    headers: (model) => ({
      "user-agent": `grok-shell/${XAI_CLIENT_VERSION} (macos; aarch64)`,
      "x-grok-client-identifier": "grok-shell",
      "x-grok-client-version": XAI_CLIENT_VERSION,
      "x-grok-client-mode": "interactive",
      "x-xai-token-auth": "xai-grok-cli",
      "x-authenticateresponse": "authenticate-response",
      "x-grok-model-override": model,
      ...(userId === undefined ? {} : { "x-grok-user-id": userId }),
    }),
    system: { role: "system", shape: "string" },
    wrapSystemPrompt: identity,
    contentShape: "flat",
    parallelToolCalls: undefined,
    // The proxy's own requests send neither field.
    maxOutputTokens: false,
    temperature: false,
    lenientTools: false,
    reasoningSummary: "detailed",
    effort: topEffort("high"),
    codeMode: false,
  };
}

export function dialectOf(
  kind: ResponsesKind,
  binding: ProviderBinding,
): Dialect {
  switch (kind) {
    case "openai-responses":
      return openaiResponses(binding);
    case "codex":
      return codex(binding);
    case "xai":
      return xai(binding);
  }
}
