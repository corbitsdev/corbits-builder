import { type } from "arktype";

const port = type("string.integer.parse").to("1 <= number.integer <= 65535");

const origin = type("string.url.parse").pipe((url, ctx) =>
  (url.protocol === "http:" || url.protocol === "https:") &&
  !url.username &&
  !url.password &&
  url.pathname === "/" &&
  !url.search &&
  !url.hash
    ? url.origin
    : ctx.error(
        "an HTTP(S) origin without credentials, path, query or fragment",
      ),
);

const WebEnv = type({
  "+": "delete",
  UI_PORT: port.default("5173"),
  UI_SERVER_ORIGIN: origin.default("http://localhost:8100"),
  // What a desktop build calls itself when it is not a tagged release (apps/desktop/scripts/build-version.ts).
  "BUILDER_BUILD_VERSION?": "string > 0",
});

export function readWebEnvironment(
  raw: Record<string, string | undefined> = process.env,
): typeof WebEnv.infer {
  const defined = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== undefined),
  );
  const parsed = WebEnv(defined);
  if (!(parsed instanceof type.errors)) return parsed;
  const lines = parsed.map(
    (error) => `- ${error.propString} must be ${error.expected}`,
  );
  throw new Error(["The environment is not valid:", ...lines].join("\n"));
}
