import path from "node:path";
import { onImportSpecifier, type Rule } from "../rule.ts";

// The twin of the depcruise rule of the same name in .dependency-cruiser.cjs, so an editor shows
// the violation as it is typed and lint fails on it even before the boundaries run.
const SEAM = [
  "run-control",
  "agent-runtime",
  "worker-host",
  "inference-providers",
  "workspace-tools",
];
const IN_SEAM = new RegExp(`^packages/(${SEAM.join("|")})/`);
const CORE =
  /^@corbits-experimental\/core[^/]*(\/|$)|(^|\/)node_modules\/@corbits-experimental\//;

const inSeam = (filename: string | undefined, cwd: string | undefined) => {
  if (!filename) return false;
  const toPosix = (value: string) => value.replaceAll("\\", "/");
  const root = cwd ? toPosix(cwd) : "/";
  const relative = path.posix.relative(
    root,
    path.posix.resolve(root, toPosix(filename)),
  );
  return IN_SEAM.test(relative);
};

const rule: Rule = {
  create: (context) => {
    if (inSeam(context.filename, context.cwd)) return {};
    return onImportSpecifier((node, specifier) => {
      if (CORE.test(specifier))
        context.report({
          node,
          message: `Only the seam packages (${SEAM.join(", ")}) import Corbits Core; everything above them speaks Builder's types.`,
        });
    });
  },
};
export default rule;
