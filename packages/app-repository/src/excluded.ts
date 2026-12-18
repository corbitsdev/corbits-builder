// Installs and builds are rebuilt by setup and check-app, .builder and .inputs come from filed
// documents, .scratch holds the coder's throwaway files, and .git would let a tree rewrite the
// repository's own metadata on checkout.
const EXCLUDED_DIRECTORIES: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  ".git",
  ".builder",
  ".inputs",
  ".scratch",
]);

// Secrets (environment files, the example one included, keys, registry credentials) and local
// databases never enter the repository.
const EXCLUDED_FILE =
  /^(\.env.*|\.npmrc|\.dev\.vars|.*\.(db|db-wal|db-shm|pem|key|p12)|.*\.sqlite.*)$/;

/** Paths never committed: node_modules, dist, .env*, .builder, inputs. One copy of the rule. */
export const EXCLUDED = (path: string): boolean => {
  const segments = path.toLowerCase().split("/");
  const name = segments.at(-1) ?? "";
  return (
    segments.some((segment) => EXCLUDED_DIRECTORIES.has(segment)) ||
    EXCLUDED_FILE.test(name)
  );
};
