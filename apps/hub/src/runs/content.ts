import type { ConversationEntry } from "@corbits-builder/run-control";

/**
 * A tool result's content as the person reads it: its text, whichever way the tool answered.
 * Core keeps a result as a string or as content blocks; a block that is not text has no words to
 * show.
 */
export function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .flatMap((block: unknown) =>
        typeof block === "object" &&
        block !== null &&
        (block as { type?: unknown }).type === "text" &&
        typeof (block as { text?: unknown }).text === "string"
          ? [(block as { text: string }).text]
          : [],
      )
      .join("\n");
  return content === undefined ? "" : JSON.stringify(content);
}

/** The text blocks of a turn, joined; undefined for a turn with no words. */
export function entryText(entry: ConversationEntry): string | undefined {
  let text = "";
  for (const block of entry.content)
    if (block.type === "text") text += block.text;
  return text.trim() === "" ? undefined : text;
}

/** A value a run handed over (a child's input or output) as text. */
export function handedText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null) {
    const { content, text } = value as { content?: unknown; text?: unknown };
    if (typeof content === "string") return content;
    if (typeof text === "string") return text;
  }
  return value === undefined ? "" : JSON.stringify(value);
}

/** A JSON object's fields; undefined for text that is not JSON or not an object. */
export function parsedObject(
  json: string,
): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
