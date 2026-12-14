// The worker offers an MCP server's tools to the model as `<server>__<tool>`, since providers allow
// no dot in a tool name; the web reads them as `<server>.<tool>`.
const OFFERED_SEPARATOR = "__";

/** A tool's name as the web reads it. */
export const wireToolName = (name: string): string => {
  const at = name.indexOf(OFFERED_SEPARATOR);
  return at <= 0
    ? name
    : `${name.slice(0, at)}.${name.slice(at + OFFERED_SEPARATOR.length)}`;
};
