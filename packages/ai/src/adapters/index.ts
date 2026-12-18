import {
  callTool,
  createInferenceScripted,
  say,
} from "@corbits-experimental/core-adapter-inference-scripted";
import {
  blockMarker,
  type Fetch,
  type OnDelta,
} from "@corbits-experimental/core-adapter-kit";
import type {
  ContentBlock,
  Inference,
  Turn,
} from "@corbits-experimental/core-protocol";
import { CHATGPT_PROVIDER, CUSTOM_APIS } from "../catalog.ts";
import { getModelFamily, resolveModelFamily } from "../families/index.ts";
import type { Model } from "../models.ts";
import {
  anthropicApi,
  createAnthropicInference,
  normalizeAnthropicTurns,
  type AnthropicInferenceOptions,
} from "./anthropic.ts";
import {
  createGoogleInference,
  googleApi,
  joinSignedText,
  supportsCombinedHostedTools,
} from "./google-genai.ts";
import {
  createOpenaiInference,
  gatewayHeaders,
  normalizeCompatSse,
  type OpenaiInferenceOptions,
} from "./openai.ts";
import {
  createResponsesInference,
  openaiApi,
  withoutSealedReasoning,
  xaiApi,
  type ResponsesInferenceOptions,
} from "./responses.ts";

export {
  anthropicApi,
  callTool,
  createAnthropicInference,
  createInferenceScripted,
  createOpenaiInference,
  createResponsesInference,
  gatewayHeaders,
  joinSignedText,
  normalizeAnthropicTurns,
  normalizeCompatSse,
  openaiApi,
  say,
  xaiApi,
  type AnthropicInferenceOptions,
  type OpenaiInferenceOptions,
  type ResponsesInferenceOptions,
};

export type AdapterFamily = "openai" | "anthropic" | "xai" | "google";

export type ModelWebCapabilities = {
  webSearch: boolean;
  webFetch: boolean;
};

export type ModelInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
  refusedByModel?: Map<string, Set<string>>;
};

type MediaKind = "image" | "document";

const RESPONSES_PROVIDERS = new Set([
  CHATGPT_PROVIDER,
  "openai-responses",
  "openai-compatible-responses",
  "xai",
]);

const CHAT_NEEDS_RESPONSES =
  /^openai 400: Function tools with reasoning_effort are not supported for \S+ in \/v1\/chat\/completions\./u;

// Google words its per-minute limits as "Quota exceeded", so a bare "quota" is not proof of a spent budget.
const ZEN_SPENT_LIMIT = /spend limit|free usage limit|insufficient_quota/iu;

const IMAGE_REJECTIONS = [
  /(?:does not|doesn't|do not|don't|cannot|can't|not|no)\b[^.\n]{0,30}?\b(?:support|accept|handle|process|read|allow)\b[^.\n]{0,20}\b(?:images?|vision|image[_ ]inputs?|image_url|input_image)\b/iu,
  /\b(?:images?|vision|image[_ ]inputs?|image_url|input_image)\b[^.\n]{0,30}\b(?:not supported|unsupported|only supported|not allowed|not permitted|not a vision)\b/iu,
  /\b(?:unsupported|invalid|unreadable|corrupt(?:ed)?|malformed|empty|unknown|unexpected)[_ ]+(?:(?:input|attached)[_ ]+)?(?:images?|image_url|input_image|vision)\b/iu,
  /\b(?:unsupported|invalid|unknown|unexpected)[_ ]+(?:value|type|variant|field|block)(?:[: ]|['"]){1,3}\b(?:image_url|input_image)\b/iu,
  /\b(?:could not|unable to|failed to)[_ ]+(?:download|read|parse|process|decode)[_ ]+(?:(?:the|this|an|input|attached)[_ ]+)?images?\b/iu,
  /\b(?:unsupported|invalid|empty)_image(?:_[a-z_]+)?\b|\bimage_(?:too_large|too_big|parse_error|url_error)\b|\bfailed_to_download_image\b/iu,
  /\bimages?\b[^.\n]{0,25}\b(?:exceeds?\b|too large|too big|could not be (?:read|decoded|processed))\b/iu,
  /\bnot a vision\b|\bvision[_ ](?:not[_ ]supported|unsupported|disabled|required)\b/iu,
  /\bimage\/[a-z0-9.+-]+/iu,
];

const DOCUMENT_REJECTIONS = [
  /(?:does not|doesn't|do not|don't|cannot|can't|not|no)\b[^.\n]{0,30}?\b(?:support|accept|handle|process|read|allow)\b[^.\n]{0,20}\b(?:pdfs?|documents?|input_file|file_data)\b/iu,
  /\b(?:pdfs?|documents?|input_file|file_data)\b[^.\n]{0,30}\b(?:not supported|unsupported|only supported|not allowed|not permitted)\b/iu,
  /\b(?:unsupported|invalid|unreadable|corrupt(?:ed)?|malformed|empty|unknown|unexpected)[_ ]+(?:(?:input|attached)[_ ]+)?(?:pdfs?|input_file|file_data|document blocks?|attached documents?)\b/iu,
  /\b(?:unsupported|invalid|unknown|unexpected)[_ ]+(?:value|type|variant|field|block)(?:[: ]|['"]){1,3}\b(?:input_file|file_data)\b/iu,
  /\b(?:could not|unable to|failed to)[_ ]+(?:download|read|parse|process)[_ ]+(?:(?:the|this|an|input|attached)[_ ]+)?(?:pdfs?|documents?)\b/iu,
  /\bunsupported[_ ]documents?(?:[_ ](?:type|format|size))?\b/iu,
  /\bpdfs?\b[^.\n]{0,25}\b(?:exceeds?\b|too large|too big|too many pages)\b/iu,
  /\bdocuments?\b[^.\n]{0,25}\b(?:exceeds? (?:the )?(?:max|maximum|size|limit|page)|too large|too big)\b/iu,
  /\bapplication\/pdf\b/iu,
];

const MEDIA_REJECTIONS = [
  /(?:does not|doesn't|do not|don't|cannot|can't|not|no)\b[^.\n]{0,30}?\b(?:support|accept|handle|process|read|allow)\b[^.\n]{0,20}\b(?:multimodal|attachments?|media[_ ]type|mime[_ ]type)\b/iu,
  /\b(?:multimodal|attachments?|media[_ ]type|mime[_ ]type)\b[^.\n]{0,30}\b(?:not supported|unsupported|not allowed|invalid)\b/iu,
  /\b(?:unsupported|invalid)[_ ](?:file|format|media|mime[_ ]type|media[_ ]type|attachment)s?\b/iu,
  /\bnot a multimodal\b|\bfile[_ ]size\b/iu,
];

/** The native provider family for a model, or undefined for custom/third-party endpoints. */
export function adapterFamily(model: Model): AdapterFamily | undefined {
  if (anthropicApi(model)) return "anthropic";
  if (googleApi(model)) return "google";
  if (xaiApi(model)) return "xai";
  if (openaiApi(model)) return "openai";
  return undefined;
}

function effectiveWebProfile(model: Model) {
  const native = adapterFamily(model);
  if (native === undefined) return undefined;
  // Builder's shell tool needs a function declaration.
  if (native === "google" && !supportsCombinedHostedTools(model.model))
    return undefined;
  const profile = resolveModelFamily(model.model);
  if (profile.id === "default") return getModelFamily(native);
  return profile;
}

/** Effective web search and web fetch capabilities for a model, honoring explicit model overrides. */
export function modelWebCapabilities(model: Model): ModelWebCapabilities {
  const profile = effectiveWebProfile(model);
  return {
    webSearch:
      model.capabilities?.webSearch ?? profile?.nativeWebSearch ?? false,
    webFetch: model.capabilities?.webFetch ?? profile?.nativeWebFetch ?? false,
  };
}

function hostOf(model: Model): string | undefined {
  return URL.parse(model.baseURL)?.hostname;
}

/** Lets a conversation that began on the Responses API carry on with a provider that cannot read its reasoning. */
function withReadableReasoning(inference: Inference): Inference {
  return {
    complete: (input, context, signal) =>
      inference.complete(
        { ...input, turns: withoutSealedReasoning(input.turns) },
        context,
        signal,
      ),
  };
}

function rejectedMediaKinds(message: string): Set<MediaKind> | undefined {
  const image = IMAGE_REJECTIONS.some((pattern) => pattern.test(message));
  const document = DOCUMENT_REJECTIONS.some((pattern) => pattern.test(message));
  if (image || document) {
    const kinds = new Set<MediaKind>();
    if (image) kinds.add("image");
    if (document) kinds.add("document");
    return kinds;
  }
  return MEDIA_REJECTIONS.some((pattern) => pattern.test(message))
    ? new Set<MediaKind>(["image", "document"])
    : undefined;
}

function rewriteMedia(
  turns: readonly Turn[],
  omit: ReadonlySet<string>,
): { turns: Turn[]; media: Map<string, MediaKind> } {
  const media = new Map<string, MediaKind>();
  const visit = <Block extends ContentBlock>(block: Block) => {
    if (
      (block.type !== "image" && block.type !== "document") ||
      block.source.kind !== "blob"
    )
      return block;
    if (omit.has(block.source.blob))
      return { type: "text" as const, text: blockMarker(block) };
    media.set(block.source.blob, block.type);
    return block;
  };
  return {
    media,
    turns: turns.map((turn) => ({
      ...turn,
      content: turn.content.map((block) =>
        block.type === "tool_result"
          ? { ...block, content: block.content.map(visit) }
          : visit(block),
      ),
    })),
  };
}

function refusedMediaSet(
  model: Model,
  refusedByModel: Map<string, Set<string>> | undefined,
): Set<string> {
  if (!refusedByModel) return new Set<string>();
  const key = `${model.provider}\0${model.baseURL}\0${model.model}`;
  let refused = refusedByModel.get(key);
  if (!refused) {
    refused = new Set<string>();
    refusedByModel.set(key, refused);
  }
  return refused;
}

/**
 * Names the images and documents a model refuses instead of sending them. They stay in the
 * conversation, so sending them again would fail every later turn.
 */
function withReadableMedia(
  makeInference: (onDelta: OnDelta) => Inference,
  onDelta?: OnDelta,
  refused = new Set<string>(),
): Inference {
  return {
    async complete(input, context, signal) {
      let deltas = 0;
      const inference = makeInference((delta, deltaContext) => {
        deltas += 1;
        onDelta?.(delta, deltaContext);
      });
      const dropped = new Set<string>();
      let { turns, media } = rewriteMedia(input.turns, refused);
      while (true) {
        const before = deltas;
        const result = await inference.complete(
          { ...input, turns },
          context,
          signal,
        );
        if (result.ok) {
          for (const blob of dropped) refused.add(blob);
          return result;
        }
        if (
          result.error.code !== "invalid-request" ||
          deltas !== before ||
          media.size === 0
        )
          return result;
        const kinds = rejectedMediaKinds(result.error.message);
        if (kinds === undefined) return result;
        const next = new Set<string>();
        for (const [blob, kind] of media) {
          if (kinds.has(kind)) next.add(blob);
        }
        if (next.size === 0) return result;
        for (const blob of next) dropped.add(blob);
        ({ turns, media } = rewriteMedia(turns, next));
      }
    },
  };
}

function selectNonChatInference(
  model: Model,
  options: ModelInferenceOptions,
): Inference | undefined {
  const capabilities = modelWebCapabilities(model);
  if (model.provider === "anthropic") {
    return createAnthropicInference(model, { ...options, capabilities });
  }
  if (model.provider === "google-genai") {
    return createGoogleInference(model, { ...options, capabilities });
  }
  if (RESPONSES_PROVIDERS.has(model.provider)) {
    return createResponsesInference(model, { ...options, capabilities });
  }
  return undefined;
}

/** Builds the Core `Inference` port for a single Builder `Model`, honoring its capabilities and `onDelta`. */
export function createModelInference(
  model: Model,
  options: ModelInferenceOptions = {},
): Inference {
  const { refusedByModel, ...adapterOptions } = options;
  const host = hostOf(model);
  const usesResponses = RESPONSES_PROVIDERS.has(model.provider);
  const isChatProvider =
    model.provider !== "anthropic" &&
    model.provider !== "google-genai" &&
    !usesResponses;
  const inference = withReadableMedia(
    (onDelta) => {
      const callOptions: ModelInferenceOptions = { ...adapterOptions, onDelta };
      const selected =
        selectNonChatInference(model, callOptions) ??
        createOpenaiInference(model, callOptions);
      return usesResponses ? selected : withReadableReasoning(selected);
    },
    adapterOptions.onDelta,
    refusedMediaSet(model, refusedByModel),
  );
  const isZen = host === "opencode.ai";
  const guideToResponses = isChatProvider && host === "api.openai.com";
  if (!isZen && !guideToResponses) return inference;

  return {
    async complete(input, context, signal) {
      const result = await inference.complete(input, context, signal);
      if (result.ok) return result;
      const { error } = result;
      if (guideToResponses && CHAT_NEEDS_RESPONSES.test(error.message)) {
        const message = `${model.model} cannot use tools through ${CUSTOM_APIS["openai-compatible"]}. In Settings, select ${CUSTOM_APIS["openai-responses"]} for this provider, then try again.`;
        return { ...result, error: { ...error, message } };
      }
      // Retrying cannot clear a spent Zen budget.
      if (
        isZen &&
        error.code === "rate-limited" &&
        ZEN_SPENT_LIMIT.test(error.message)
      ) {
        return { ...result, error: { ...error, retryable: false } };
      }
      return result;
    },
  };
}
