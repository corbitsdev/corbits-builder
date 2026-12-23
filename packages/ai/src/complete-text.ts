import { bytesReader, textOf } from "@corbits-experimental/core-protocol";
import { createModelInference, joinSignedText } from "./adapters/index.ts";
import type { Model } from "./models.ts";

const MAX_OUTPUT_TOKENS = 2048;

/** One short answer from a model outside any run, or undefined when it gives no complete one. */
export async function completeText(
  model: Model,
  { systemPrompt, text }: { systemPrompt: string; text: string },
  signal: AbortSignal,
): Promise<string | undefined> {
  const inference = createModelInference({
    ...model,
    capabilities: { webSearch: false, webFetch: false },
  });
  const runId = crypto.randomUUID();
  const result = await inference.complete(
    {
      source: { sourceId: "default", model: model.model },
      turns: [
        {
          role: "user",
          content: [{ type: "text", text }],
          at: new Date().toISOString(),
        },
      ],
      tools: [],
      options: {
        systemPrompt,
        // More effort can ask for a thinking budget above the output cap, which Anthropic refuses.
        effort: "low",
        maxTokens: Math.min(
          model.maxTokens ?? MAX_OUTPUT_TOKENS,
          MAX_OUTPUT_TOKENS,
        ),
      },
    },
    {
      runId,
      intentId: runId,
      directorRef: "builder/complete-text",
      bytes: bytesReader(undefined, runId),
    },
    signal,
  );
  if (!result.ok || result.output.stopReason !== "end") return undefined;
  return textOf(joinSignedText(result.output.turn.content));
}
