export function serverOrigin(): string {
  return typeof window === "undefined" ? "" : window.location.origin;
}

/** Same-origin through the proxy; cookies ride the page's own jar. */
export function serverCredentials(): RequestCredentials {
  return "include";
}

/** `withCredentials` for `EventSource`, which has no `RequestCredentials` union. */
export function serverEventSourceCredentials(): boolean {
  return false;
}
