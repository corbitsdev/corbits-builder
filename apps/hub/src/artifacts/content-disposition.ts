/**
 * A Content-Disposition value that carries a non-Latin-1 filename without breaking the header. A
 * header may hold only Latin-1, so a non-ASCII name gets an ASCII stand-in in `filename=` and the
 * real name, RFC 5987-encoded, in `filename*=`, which browsers prefer.
 */
export function contentDispositionHeader(
  disposition: "inline" | "attachment",
  filename: string,
): string {
  const stripped = filename.replace(/[\r\n"\\]/g, "").trim();
  const cleaned = stripped === "" ? "download" : stripped;
  if (/^[\x20-\x7e]*$/.test(cleaned))
    return `${disposition}; filename="${cleaned}"`;
  const ascii = cleaned.replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(cleaned).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
