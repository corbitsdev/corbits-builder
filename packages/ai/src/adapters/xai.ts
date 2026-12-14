import { ProtocolMismatchError, type ProviderAdapter } from "@intx/inference";
import type { ImageBlock, InferenceEvent } from "@intx/types/runtime";
import { type } from "arktype";
import type { Model } from "../models.ts";
import { hasToolType, ResponsesContentPartDone, ResponsesRequestBody, urlCitationEvent, withResponsesImages } from "./openai.ts";

const XAI_PROVIDER = "xai";

/** A custom provider may speak the Responses API without running xAI's tools, so only xAI's hosts count. */
export function xaiApi(model: Model): boolean {
  if (model.provider === XAI_PROVIDER) return true;
  if (model.provider !== "openai-responses" && model.provider !== "openai-compatible-responses") return false;
  if (!URL.canParse(model.baseURL)) return false;
  const host = new URL(model.baseURL).hostname;
  return host === "api.x.ai" || host.endsWith(".x.ai");
}

const XaiUrlCitation = type({
  type: "'url_citation'",
  url: "string",
  "title?": "string",
  "start_index?": "number",
  "end_index?": "number",
});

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
    const done = ResponsesContentPartDone(parsed);
    if (done instanceof type.errors || !done.part.annotations || done.part.annotations.length === 0) {
      return adapter.parseResponse(sseData);
    }
    const citations: (typeof XaiUrlCitation.infer)[] = [];
    const otherAnnotations: unknown[] = [];
    let needsSpanlessHandling = false;
    for (const raw of done.part.annotations) {
      if (raw.type !== "url_citation") {
        otherAnnotations.push(raw);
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

    const citationEvents = citations.map((annotation) =>
      urlCitationEvent(
        done.part.text,
        annotation.title === undefined ? { url: annotation.url } : { url: annotation.url, title: annotation.title },
        validSpan(annotation, done.part.text.length),
      ),
    );
    if (otherAnnotations.length === 0) return citationEvents;
    const basePayload = { ...done, part: { ...done.part, annotations: otherAnnotations } };
    return [...adapter.parseResponse(JSON.stringify(basePayload)), ...citationEvents];
  };
}

/** `shown` holds the images each shell call showed, by call id. */
export function xaiAdapter(adapter: ProviderAdapter, shown: ReadonlyMap<string, readonly ImageBlock[]>): ProviderAdapter {
  return {
    ...adapter,
    parseResponse: parseXaiResponse(adapter),
    buildRequest(messages, model, options) {
      const request = adapter.buildRequest(messages, model, options);
      const body = ResponsesRequestBody.assert(JSON.parse(request.body));
      const input = body.input?.map((item) => withResponsesImages(item, shown));
      const tools = body.tools ?? [];
      const nextTools = hasToolType(tools, "web_search") ? tools : [...tools, { type: "web_search" }];
      return { ...request, body: JSON.stringify({ ...body, input, tools: nextTools }) };
    },
  };
}
