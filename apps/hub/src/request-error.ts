import { fileURLToPath } from "node:url";
import { hasCode } from "@corbits-builder/plugin";

const sourceFiles = [
  "apps/hub/src/app.ts",
  "apps/hub/src/hub-services.ts",
  "apps/hub/src/middleware/correlation.ts",
  "apps/hub/src/access/index.ts",
] as const;
const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

// A thrown error's code, such as ENOENT, EAUTH, a Postgres SQLSTATE or isomorphic-git's
// NotFoundError, names what failed without the message's paths; anything else it carries is left out.
export const errorCode = (error: unknown) => {
  const code = codeOf(error);
  return code !== undefined && /^[A-Za-z0-9][A-Za-z0-9_]{0,63}$/.test(code)
    ? { errorCode: code }
    : {};
};

/** What a log line may carry of a thrown error: its code, its type and where in the hub it was thrown. */
export const errorMetadata = (error: unknown) => ({
  ...errorCode(error),
  ...requestErrorMetadata(error),
});

// A wrapper such as Drizzle's query error carries no code of its own, only the driver's as its cause.
function codeOf(error: unknown) {
  if (hasCode(error)) return error.code;
  if (error instanceof Error && hasCode(error.cause)) return error.cause.code;
  return undefined;
}

// Never emit error-supplied filenames, messages, causes, or custom names.
export function requestErrorMetadata(error: unknown) {
  const errorType =
    [TypeError, ReferenceError, RangeError, SyntaxError].find(
      (known) => error instanceof known,
    )?.name ?? (error instanceof Error ? "Error" : "UnknownError");
  const errorLocations: string[] = [];
  if (
    error instanceof Error &&
    typeof error.stack === "string" &&
    error.stack.length <= 8192
  ) {
    for (const line of error.stack.split("\n").slice(1, 21)) {
      if (line.length > 512) continue;
      const frame =
        /^ {0,8}at (?:[^()\r\n]{1,80} \()?(.+):([1-9]\d{0,5}):([1-9]\d{0,4})\)?$/.exec(
          line,
        );
      if (frame === null) continue;
      const source = sourceFiles.find(
        (file) => repositoryRoot + file === frame[1],
      );
      if (source === undefined) continue;
      errorLocations.push(`${source}:${frame[2]}:${frame[3]}`);
      // Eight frames of three fixed filenames with bounded decimal coordinates stay below 1 KiB.
      if (errorLocations.length === 8) break;
    }
  }
  return { errorType, errorLocations };
}
