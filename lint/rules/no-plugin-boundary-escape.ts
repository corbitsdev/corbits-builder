import path from "node:path";
import { onImportSpecifier, type Rule } from "../rule.ts";

const HOST_PACKAGES = new Set([
  "@corbits-builder/server-app",
  "@corbits-builder/ai",
  "@corbits-builder/isolation",
]);
const ALLOWED_PACKAGES = new Set([
  "@corbits-builder/plugin",
  "@corbits-builder/plugin-ui",
  "@corbits-builder/schemas",
  "@corbits-builder/plan",
  "@corbits-builder/publish-contract",
  "@corbits-builder/zip",
]);

export const HOST_MESSAGE =
  "A plugin reaches the host only through @corbits-builder/plugin, never the server's or runtime adapter's own modules.";
export const OTHER_PLUGIN_MESSAGE =
  "A plugin never imports another plugin; what plugins share belongs in @corbits-builder/plugin, @corbits-builder/plugin-ui, @corbits-builder/schemas, @corbits-builder/plan, @corbits-builder/publish-contract or @corbits-builder/zip.";
export const ESCAPE_MESSAGE =
  "A plugin imports only its own files; a relative path never leaves its folder.";

const toPosix = (filePath: string) => filePath.replaceAll("\\", "/");

const pluginRootFor = (
  filename: string | undefined,
  cwd: string | undefined,
): { fileDir: string; pluginRoot: string } | undefined => {
  if (!filename) return undefined;
  const normFile = toPosix(filename);
  const normCwd = cwd ? toPosix(cwd) : "/";
  const absFile = path.posix.resolve(normCwd, normFile);
  const rel = path.posix.relative(normCwd, absFile);
  if (rel.startsWith("plugins/")) {
    const pluginName = rel.split("/")[1];
    if (pluginName && rel.length > `plugins/${pluginName}/`.length) {
      return {
        fileDir: path.posix.dirname(absFile),
        pluginRoot: path.posix.join(normCwd, "plugins", pluginName),
      };
    }
  }
  const match = /^(.*\/plugins\/[^/]+)\/.+$/.exec(absFile);
  if (match?.[1]) {
    return {
      fileDir: path.posix.dirname(absFile),
      pluginRoot: match[1],
    };
  }
  return undefined;
};

const isRelativeSpecifier = (specifier: string) =>
  specifier === "." ||
  specifier === ".." ||
  specifier.startsWith("./") ||
  specifier.startsWith("../");

const escapesRoot = (
  fileDir: string,
  pluginRoot: string,
  specifier: string,
) => {
  const resolved = path.posix.resolve(fileDir, specifier);
  const rel = path.posix.relative(pluginRoot, resolved);
  return rel === ".." || rel.startsWith("../") || path.posix.isAbsolute(rel);
};

// Enforces plugin isolation at any folder depth without repeating depth-specific overrides.
const rule: Rule = {
  create: (context) => {
    const location = pluginRootFor(context.filename, context.cwd);
    return onImportSpecifier((node, specifier) => {
      if (specifier.startsWith("@plugins/")) {
        context.report({ node, message: OTHER_PLUGIN_MESSAGE });
        return;
      }
      if (specifier.startsWith("@corbits-builder/")) {
        const pkg = specifier.split("/").slice(0, 2).join("/");
        if (HOST_PACKAGES.has(pkg)) {
          context.report({ node, message: HOST_MESSAGE });
          return;
        }
        if (!ALLOWED_PACKAGES.has(pkg)) {
          context.report({ node, message: OTHER_PLUGIN_MESSAGE });
          return;
        }
      }
      if (
        location &&
        isRelativeSpecifier(specifier) &&
        escapesRoot(location.fileDir, location.pluginRoot, specifier)
      ) {
        context.report({ node, message: ESCAPE_MESSAGE });
      }
    });
  },
};
export default rule;
