import { join } from "node:path";
import {
  runSidecar,
  type Tool,
  type ToolHandler,
} from "@corbits-experimental/core-adapter-kit";
import { type } from "arktype";

export const SANDBOX_RUNNER_PATH = join(import.meta.dir, "sandbox-runner.ts");

const SerializedToolListSchema = type({
  name: "string",
  description: "string",
  inputSchema: "Record<string, unknown>",
  handlerSource: "string",
}).array();

const ToolHandlerSchema = type("Function").as<ToolHandler>();
const HandlerModuleSchema = type({ default: ToolHandlerSchema });

const ToolArraySchema = type({
  name: "string",
  description: "string",
  inputSchema: "Record<string, unknown>",
  handler: ToolHandlerSchema,
}).array();

const NamedToolsModuleSchema = type({ tools: ToolArraySchema });
const DefaultToolsModuleSchema = type({ default: ToolArraySchema });

export function encodeInlineTools(tools: readonly Tool[]): string {
  const payload = tools.map((tool) => ({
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
  const parsed = HandlerModuleSchema(await import(dataUrl));
  if (parsed instanceof type.errors) {
    throw new TypeError(
      `Serialized tool handler did not evaluate to a function: ${parsed.summary}`,
    );
  }
  return parsed.default;
}

async function decodeInlineTools(encoded: string): Promise<Tool[]> {
  const raw: unknown = JSON.parse(
    Buffer.from(encoded, "base64").toString("utf8"),
  );
  const parsed = SerializedToolListSchema(raw);
  if (parsed instanceof type.errors) {
    throw new TypeError(`Invalid inline tools payload: ${parsed.summary}`);
  }
  return Promise.all(
    parsed.map(async (entry) => ({
      name: entry.name,
      description: entry.description,
      inputSchema: entry.inputSchema,
      handler: await parseHandler(entry.handlerSource),
    })),
  );
}

function extractToolsFromModule(mod: unknown): readonly Tool[] {
  const named = NamedToolsModuleSchema(mod);
  if (!(named instanceof type.errors)) return named.tools;
  const fallback = DefaultToolsModuleSchema(mod);
  if (!(fallback instanceof type.errors)) return fallback.default;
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
