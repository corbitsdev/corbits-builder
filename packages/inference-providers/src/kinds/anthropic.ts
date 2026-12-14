// Anthropic Messages, on Core's adapter, with the request edits Builder needs on the way out.
import { createInferenceAnthropic } from "@corbits-experimental/core-adapter-inference-anthropic";
import type { ProviderBinding } from "../types.ts";
import {
  isJson,
  isTextLikeMediaType,
  rewritingBody,
  rewritingHeaders,
  type Json,
  type WireCall,
} from "../wire.ts";

// Anthropic takes a base64 document only as a PDF, so a text attachment is refused and, staying in
// the history, refuses every later turn. A plain-text source carries the decoded text instead, and
// `text/plain` is the only media type that source takes. Bytes that are not UTF-8 arrive as
// replacement characters, which keeps the call valid.
function asTextDocument(block: unknown): unknown {
  if (!isJson(block) || block["type"] !== "document") return block;
  const source = block["source"];
  if (!isJson(source) || source["type"] !== "base64") return block;
  const mediaType = source["media_type"];
  const data = source["data"];
  if (typeof mediaType !== "string" || typeof data !== "string") return block;
  if (!isTextLikeMediaType(mediaType)) return block;
  const text = new TextDecoder().decode(Buffer.from(data, "base64"));
  return {
    ...block,
    source: { type: "text", media_type: "text/plain", data: text },
  };
}

export function textDocuments(body: Json): Json {
  const messages = body["messages"];
  if (!Array.isArray(messages)) return body;
  return {
    ...body,
    messages: messages.map((message: unknown) => {
      if (!isJson(message) || !Array.isArray(message["content"]))
        return message;
      return { ...message, content: message["content"].map(asTextDocument) };
    }),
  };
}

export function anthropicWire(binding: ProviderBinding): WireCall {
  const { credential } = binding;
  const apiKey = credential.type === "none" ? "" : credential.value;
  return async ({ input, context, signal, fetch, emit }) => {
    let send = rewritingBody(fetch, textDocuments);
    // Core's adapter speaks API keys; a bearer token or a keyless endpoint changes the header.
    if (credential.type !== "api-key") {
      send = rewritingHeaders(send, (headers) => {
        headers.delete("x-api-key");
        if (credential.type === "bearer")
          headers.set("authorization", `Bearer ${credential.value}`);
      });
    }
    const inference = createInferenceAnthropic({
      apiKey,
      ...(binding.baseUrl === undefined ? {} : { baseUrl: binding.baseUrl }),
      fetch: send,
      defaultModel: binding.model,
      onDelta: (delta) => {
        emit(delta);
      },
    });
    return inference.complete(input, context, signal);
  };
}
