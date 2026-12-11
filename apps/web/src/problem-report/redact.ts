const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const DB_URL_CREDS_PATTERN =
  /\b([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi;
const INVITE_PATH_PATTERN = /(\/invit(?:e|es|ations)\/)[^/?#\s]+/gi;
const JWT_PATTERN =
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g;
const PEM_PATTERN =
  /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g;
const PROVIDER_KEY_PATTERN =
  /(?<![A-Za-z0-9_-])(?:sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{10,}|sk_(?:live|test)_[A-Za-z0-9]{10,}|pk_(?:live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})(?![A-Za-z0-9_-])/g;
const QUERY_SECRET_PATTERN =
  /([?&](?:token|code|ticket|key|api_key|apikey|secret|client_secret|sig|signature|access_token|refresh_token|id_token|session_token|auth|password)=)[^&#\s]+/gi;
const REDACTED = "[REDACTED]";
// Matches secret keys while leaving plural counters like maxTokens intact.
const SENSITIVE_KEY_PATTERN =
  /^(?:.*(?:secret|password|passwd|authorization|cookie|credential|api[_-]?key|private[_-]?key|access[_-]?key|session[_-]?id).*|.*token)$/i;

export function redactString(value: string): string {
  return value
    .replace(PEM_PATTERN, REDACTED)
    .replace(DB_URL_CREDS_PATTERN, `$1${REDACTED}:${REDACTED}@`)
    .replace(BEARER_PATTERN, `Bearer ${REDACTED}`)
    .replace(JWT_PATTERN, REDACTED)
    .replace(PROVIDER_KEY_PATTERN, REDACTED)
    .replace(QUERY_SECRET_PATTERN, `$1${REDACTED}`)
    .replace(INVITE_PATH_PATTERN, `$1${REDACTED}`);
}

export function redactValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === "string") return redactString(value);
  if (typeof value !== "object" || value === null) return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactValue(item, seen));
    }

    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        clean[key] = REDACTED;
        continue;
      }
      clean[key] = redactValue(entry, seen);
    }
    return clean;
  } finally {
    seen.delete(value);
  }
}
