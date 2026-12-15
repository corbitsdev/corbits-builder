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
