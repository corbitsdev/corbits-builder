// OpenAI Responses, the Codex backend of a ChatGPT sign-in and xAI's CLI proxy: one wire protocol
// in three dialects, written on the kit's `providerCall`.
import { providerCall } from "@corbits-experimental/core-adapter-kit";
import type { ProviderBinding } from "../types.ts";
import type { WireCall } from "../wire.ts";
import { codeModeBody } from "./code-mode.ts";
import { dialectOf, type ResponsesKind } from "./dialect.ts";
import { buildBody, derivePromptCacheKey, signatureTag } from "./request.ts";
import { ResponsesStream, type ScriptReader } from "./stream.ts";

export function responsesWire(
  binding: ProviderBinding,
  kind: ResponsesKind,
): WireCall {
  const dialect = dialectOf(kind, binding);
  const url = `${dialect.baseUrl.replace(/\/+$/u, "")}${dialect.path}`;
  const tag = signatureTag(dialect.provider, dialect.baseUrl);
  const { credential } = binding;
  const secrets = credential.type === "none" ? [] : [credential.value];
  return ({ input, context, signal, fetch, emit }) => {
    const cacheKey = derivePromptCacheKey(
      input.source.sourceId,
      binding.model,
      input.turns[0],
    );
    // The body decides the script reader, and the stream is made after the body is.
    let readScript: ScriptReader | undefined;
    const complete = providerCall({
      provider: dialect.provider,
      url,
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
        ...(credential.type === "none"
          ? {}
          : { authorization: `Bearer ${credential.value}` }),
        ...dialect.headers(binding.model, cacheKey),
      },
      secrets,
      defaultModel: binding.model,
      fetch,
      body: (request, model, media) => {
        const body = buildBody(request, model, media, {
          dialect,
          tag,
          promptCacheKey: cacheKey,
        });
        if (!dialect.codeMode) return body;
        const coded = codeModeBody(body, request.turns);
        if (coded === undefined) return body;
        readScript = coded.readScript;
        return coded.body;
      },
      stream: (model, delta) =>
        new ResponsesStream(
          { provider: dialect.provider, model, tag, readScript },
          delta,
        ),
      onDelta: (delta) => {
        emit(delta);
      },
    });
    return complete(input, context, signal);
  };
}
