import { ProtocolMismatchError, type ProviderAdapter } from "@intx/inference";
import type { ImageBlock, InferenceEvent } from "@intx/types/runtime";
import { type } from "arktype";
import type { Model } from "../models.ts";

const XAI_PROVIDER = "xai";

/** A custom provider may speak the Responses API without running xAI's tools, so only xAI's hosts count. */
export function xaiApi(model: Model): boolean {
  if (model.provider === XAI_PROVIDER) return true;
  if (model.provider !== "openai-responses" && model.provider !== "openai-compatible-responses") return false;
  if (!URL.canParse(model.baseURL)) return false;
  const host = new URL(model.baseURL).hostname;
  return host === "api.x.ai" || host.endsWith(".x.ai");
}

const ToolEntry = type({ "type?": "string" });
const RequestBody = type({ "input?": "unknown[]", "tools?": "unknown[]" });
const CallOutput = type({ type: "'function_call_output'", call_id: "string", output: "string" });

const XaiUrlCitation = type({
  type: "'url_citation'",
  url: "string",
  "title?": "string",
  "start_index?": "number",
  "end_index?": "number",
});

const ContentPartDone = type({
  type: "'response.content_part.done'",
  part: {
    type: "'output_text'",
    text: "string",
    "annotations?": type({ type: "string" }).array(),
  },
});

function inputImage({ source }: ImageBlock) {
  if (source.kind === "base64") return { type: "input_image", image_url: `data:${source.mimeType};base64,${source.data}` };
  if (source.kind === "url") return { type: "input_image", image_url: source.url };
  if (source.kind === "file-reference") return { type: "input_image", file_id: source.reference };
  source satisfies never;
  throw new Error("xAI adapter: unsupported image source kind");
}

// xAI's Responses API takes a function_call_output's output as text or as a list of input parts.
function withImages(item: unknown, shown: ReadonlyMap<string, readonly ImageBlock[]>): unknown {
  const output = CallOutput(item);
  if (output instanceof type.errors) return item;
  const images = shown.get(output.call_id);
  if (!images || images.length === 0) return item;
  return { ...output, output: [{ type: "input_text", text: output.output }, ...images.map(inputImage)] };
}

function hasToolType(tools: readonly unknown[], toolType: string): boolean {
  return tools.some((entry) => {
    const parsed = ToolEntry(entry);
    return !(parsed instanceof type.errors) && parsed.type === toolType;
  });
}

function validSpan(annotation: typeof XaiUrlCitation.infer, textLength: number): { start: number; end: number } | undefined {
  const { start_index: start, end_index: end } = annotation;
  if (
    start === undefined ||
    end === undefined ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start ||
    end > textLength
  ) {
    return undefined;
  }
  return { start, end };
}

// xAI's Responses stream can emit url_citation annotations without character offsets (or with
// zero-length spans), which Interchange's strict Responses parser rejects. Parse spanless citations
// here and leave standard spanned events to the base adapter.
function parseXaiResponse(adapter: ProviderAdapter): ProviderAdapter["parseResponse"] {
  return (sseData: string): InferenceEvent[] => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(sseData);
    } catch {
      // Malformed JSON is the base adapter's to reject with ProtocolMismatchError.
      return adapter.parseResponse(sseData);
    }
    const done = ContentPartDone(parsed);
    if (done instanceof type.errors || !done.part.annotations || done.part.annotations.length === 0) {
      return adapter.parseResponse(sseData);
    }
    const citations: (typeof XaiUrlCitation.infer)[] = [];
    let needsSpanlessHandling = false;
    for (const raw of done.part.annotations) {
      if (raw.type !== "url_citation") {
        needsSpanlessHandling = true;
        continue;
      }
      const annotation = XaiUrlCitation(raw);
      if (annotation instanceof type.errors) {
        throw new ProtocolMismatchError(`xai url_citation: ${annotation.summary}`, raw);
      }
      if (!validSpan(annotation, done.part.text.length)) needsSpanlessHandling = true;
      citations.push(annotation);
    }
    if (!needsSpanlessHandling) return adapter.parseResponse(sseData);

    return citations.map((annotation) => {
      const source = annotation.title === undefined ? { uri: annotation.url } : { uri: annotation.url, title: annotation.title };
      const span = validSpan(annotation, done.part.text.length);
      if (span) {
        return {
          type: "inference.citation" as const,
          seq: 0,
          data: {
            citation: {
              type: "citation" as const,
              citedText: done.part.text.slice(span.start, span.end),
              source,
              textOffset: span,
            },
          },
        };
      }
      return {
        type: "inference.citation" as const,
        seq: 0,
        data: {
          citation: {
            type: "citation" as const,
            citedText: annotation.title ?? annotation.url,
            source,
          },
        },
      };
    });
  };
}

/** `shown` holds the images each shell call showed, by call id. */
export function xaiAdapter(adapter: ProviderAdapter, shown: ReadonlyMap<string, readonly ImageBlock[]>): ProviderAdapter {
  return {
    ...adapter,
    parseResponse: parseXaiResponse(adapter),
    buildRequest(messages, model, options) {
      const request = adapter.buildRequest(messages, model, options);
      const body = RequestBody.assert(JSON.parse(request.body));
      const input = body.input?.map((item) => withImages(item, shown));
      const tools = body.tools ?? [];
      const nextTools = hasToolType(tools, "web_search") ? tools : [...tools, { type: "web_search" }];
      return { ...request, body: JSON.stringify({ ...body, input, tools: nextTools }) };
    },
  };
}
