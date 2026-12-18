export type PermissionInput = {
  permission: string;
  requestingUrl: string;
  embeddingOrigin?: string;
  mediaTypes?: readonly string[];
  fileAccessType?: "readable" | "writable";
};

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
  "::1",
]);

const APP_CLIPBOARD_PERMISSIONS: ReadonlySet<string> = new Set([
  "clipboard-read",
  "clipboard-sanitized-write",
]);

const PREVIEW_PERMISSIONS: ReadonlySet<string> = new Set([
  "media",
  "geolocation",
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
]);

/** Whether `url` may load in an app window: only the server's own origin may. */
export function isAppURL(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

/** Whether `url` may be handed to the system browser; other schemes could launch local programs. */
export function opensExternally(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

function isPreviewOrigin(url: string, appOrigin: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "http:" &&
      LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) &&
      parsed.origin !== appOrigin
    );
  } catch {
    return false;
  }
}

/**
 * Unified permission allowlist installed on Electron's `setPermissionCheckHandler` and
 * `setPermissionRequestHandler`: denies `openExternal` unconditionally, allows Builder's own
 * origin audio-only microphone, clipboard, and readable folder access, and allows loopback
 * preview origins the permissions gated by the preview panel's iframe policy.
 */
export function allowsPermission(
  input: PermissionInput,
  appOrigin: string | undefined,
): boolean {
  if (appOrigin === undefined || input.permission === "openExternal")
    return false;
  if (input.requestingUrl === "") return false;
  if (
    input.embeddingOrigin !== undefined &&
    input.embeddingOrigin !== "" &&
    !isAppURL(input.embeddingOrigin, appOrigin)
  ) {
    return false;
  }
  if (isAppURL(input.requestingUrl, appOrigin)) {
    if (APP_CLIPBOARD_PERMISSIONS.has(input.permission)) return true;
    if (input.permission === "fileSystem") {
      return input.fileAccessType === "readable";
    }
    if (input.permission !== "media") return false;
    return (
      input.mediaTypes !== undefined &&
      input.mediaTypes.length > 0 &&
      input.mediaTypes.every((kind) => kind === "audio")
    );
  }
  if (isPreviewOrigin(input.requestingUrl, appOrigin)) {
    return PREVIEW_PERMISSIONS.has(input.permission);
  }
  return false;
}
