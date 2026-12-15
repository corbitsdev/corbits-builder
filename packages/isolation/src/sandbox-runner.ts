import { join } from "node:path";
import {
  runSidecar,
  type Tool,
  type ToolHandler,
} from "@corbits-experimental/core-adapter-kit";

export const SANDBOX_RUNNER_PATH = join(import.meta.dir, "sandbox-runner.ts");

interface SerializedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handlerSource: string;
}

export function encodeInlineTools(tools: readonly Tool[]): string {
  const payload: SerializedTool[] = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    handlerSource: tool.handler.toString(),
  }));
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

async function parseHandler(source: string): Promise<ToolHandler> {
  const trimmed = source.trim();
  const isExpression =
    trimmed.startsWith("function") ||
    trimmed.startsWith("async function") ||
    trimmed.startsWith("(") ||
    trimmed.startsWith("async (") ||
    /^(?:async\s+)?[A-Za-z_$][\w$]*\s*=>/.test(trimmed);
  const moduleSource = isExpression
    ? `export default (${trimmed});`
    : `const wrapped = { ${trimmed} }; export default Object.values(wrapped)[0];`;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(moduleSource, "utf8").toString("base64")}`;
  const mod: unknown = await import(dataUrl);
  const fn =
    typeof mod === "object" && mod !== null
      ? Reflect.get(mod, "default")
      : undefined;
  if (typeof fn !== "function") {
    throw new TypeError(
      "Serialized tool handler did not evaluate to a function",
    );
  }
  return fn as ToolHandler;
}

async function decodeInlineTools(encoded: string): Promise<Tool[]> {
  const raw: unknown = JSON.parse(
    Buffer.from(encoded, "base64").toString("utf8"),
  );
  if (!Array.isArray(raw)) {
    throw new TypeError("Inline tools payload must be an array");
  }
  const tools: Tool[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) {
      throw new TypeError("Inline tool entry must be an object");
    }
    const record = entry as Record<string, unknown>;
    if (
      typeof record["name"] !== "string" ||
      typeof record["description"] !== "string" ||
      typeof record["handlerSource"] !== "string" ||
      typeof record["inputSchema"] !== "object" ||
      record["inputSchema"] === null
    ) {
      throw new TypeError("Inline tool entry is missing required fields");
    }
    tools.push({
      name: record["name"],
      description: record["description"],
      inputSchema: record["inputSchema"] as Record<string, unknown>,
      handler: await parseHandler(record["handlerSource"]),
    });
  }
  return tools;
}

function extractToolsFromModule(mod: unknown): readonly Tool[] {
  if (typeof mod !== "object" || mod === null) return [];
  const record = mod as Record<string, unknown>;
  if (Array.isArray(record["tools"])) return record["tools"] as Tool[];
  if (Array.isArray(record["default"])) return record["default"] as Tool[];
  return [];
}

async function loadToolsFromArgs(
  argv: readonly string[],
): Promise<readonly Tool[]> {
  const loaded: Tool[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === "--tools-module" && value !== undefined) {
      const mod: unknown = await import(value);
      loaded.push(...extractToolsFromModule(mod));
      i += 1;
    } else if (flag === "--tools-inline" && value !== undefined) {
      loaded.push(...(await decodeInlineTools(value)));
      i += 1;
    }
  }
  return loaded;
}

/** Runs the isolation control-channel loop inside the sandboxed runner process. */
export async function runSandboxRunner(
  tools: readonly Tool[] = [],
): Promise<void> {
  await runSidecar({ tools });
}

if (import.meta.main) {
  const tools = await loadToolsFromArgs(process.argv.slice(2));
  await runSandboxRunner(tools);
}
