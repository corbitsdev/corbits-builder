// The `tool-output://` URIs a trimmed tool result's note names, and the keys inside them. A
// compacted result's key is the time of its turn and its call id, which the run's log answers; a
// spilled shell output's is `shell-<hash>`, which the workspace keeps.

export const SAVED_RESULT_SCHEME = "tool-output://";
const SHELL_OUTPUT = "shell-";
const COMPACTED_KEY = /^(\d+)-(.+)$/;

/** The URI a note names for the saved result under `key`. */
export function savedResultUri(key: string): string {
  return `${SAVED_RESULT_SCHEME}/${key}`;
}

/** Whether a path names a saved result rather than a file. */
export function isSavedResultUri(path: string): boolean {
  return path.startsWith(SAVED_RESULT_SCHEME);
}

/** The key a tool-output URI names; models sometimes drop the third slash. Undefined for any other path. */
export function savedResultKey(path: string): string | undefined {
  if (!isSavedResultUri(path)) return undefined;
  const key = path.slice(SAVED_RESULT_SCHEME.length).replace(/^\/+/, "");
  return key === "" ? undefined : key;
}

/** The key of a compacted tool result: the time of its turn and its call id. */
export function compactedResultKey(at: string, callId: string): string {
  return `${String(Date.parse(at))}-${callId}`;
}

/** The turn time, in epoch ms, and call id a compacted result's key names; undefined for any other key. */
export function parseCompactedResultKey(
  key: string,
): { readonly at: number; readonly callId: string } | undefined {
  const parsed = COMPACTED_KEY.exec(key);
  if (parsed?.[1] === undefined || parsed[2] === undefined) return undefined;
  return { at: Number(parsed[1]), callId: parsed[2] };
}

/** The key a spilled shell output is kept under, from the output's hash. */
export function shellOutputKey(hash: string): string {
  return `${SHELL_OUTPUT}${hash}`;
}

/** Whether a key names a spilled shell output, which the workspace holds rather than the log. */
export function isShellOutputKey(key: string): boolean {
  return key.startsWith(SHELL_OUTPUT);
}
