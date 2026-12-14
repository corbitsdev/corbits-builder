import {
  PLUGIN_HINT_END,
  PLUGIN_HINT_LEAD,
} from "@corbits-builder/plugin-host/text";

// A coordinator run starts with the project's standing preferences on its first message, so its
// first turn follows them without changing the cached system prompt. A rotated run carries the
// earlier conversation itself, so nothing else is held here.
const PREFERENCE_CONTEXT_LEAD =
  "Background: the person's standing settings for how they want to work (what they say in the conversation takes precedence).";
const CONTEXT_END = "\n\nThe person's new message:\n\n";

/** The held context for a coordinator run's first message, or undefined when no preference applies. */
export function preferenceContext(
  guidance: readonly string[],
): string | undefined {
  if (guidance.length === 0) return undefined;
  return [
    PREFERENCE_CONTEXT_LEAD,
    guidance.map((line) => "- " + line).join("\n"),
  ].join("\n");
}

export const resumeMessage = (context: string | undefined, message: string) =>
  context === undefined ? message : context + CONTEXT_END + message;

/** A person-sent turn without the held preference context or plugin hint. */
export function withoutResumeContext(text: string): string {
  let message = text;
  if (text.startsWith(PREFERENCE_CONTEXT_LEAD)) {
    const end = text.indexOf(CONTEXT_END);
    // Delivered text is trimmed, so a blank new message leaves the marker without its blank line.
    if (end === -1) return text.endsWith(CONTEXT_END.trimEnd()) ? "" : text;
    message = text.slice(end + CONTEXT_END.length);
  }
  const hint = message.lastIndexOf(PLUGIN_HINT_LEAD);
  if (hint !== -1 && message.endsWith(PLUGIN_HINT_END))
    message = message.slice(0, hint);
  return message;
}
