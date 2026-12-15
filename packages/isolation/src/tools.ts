import type { HostTool, ToolResult } from "@corbits-builder/schemas/tools";
import { type } from "arktype";

type Field = {
  type?: unknown;
  enum?: unknown;
  description?: string;
  items?: { type?: unknown };
};
type Schema = { properties?: Record<string, Field>; required?: string[] };

const FieldSchema = type({
  "type?": "unknown",
  "enum?": "unknown",
  "description?": "string",
  "items?": { "type?": "unknown" },
});

const InputSchema = type({
  "properties?": type.Record("string", FieldSchema),
  "required?": "string[]",
});

/** Flags every command takes, read by the host before the command's own fields. */
export const OUTPUT_FLAGS = ["--json", "--markdown"] as const;

const schemaOf = (tool: HostTool): Schema => {
  const parsed = InputSchema(tool.inputSchema ?? {});
  return parsed instanceof type.errors ? {} : parsed;
};

const isWord = (field: Field | undefined) =>
  field?.type === "string" || Array.isArray(field?.enum);

export const commandName = (tool: HostTool) => tool.name.replaceAll("_", "-");

/** The leading text fields a call may give in order without flags, such as execute's plugin and action. */
export function positionals(tool: HostTool): string[] {
  const fields = Object.entries(schemaOf(tool).properties ?? {});
  const end = fields.findIndex(([, field]) => !isWord(field));
  return fields
    .slice(0, Math.min(end === -1 ? fields.length : end, 3))
    .map(([name]) => name);
}

export function toolHelp(tool: HostTool): string {
  const { properties = {}, required = [] } = schemaOf(tool);
  const lead = positionals(tool);
  const usage = `builder ${commandName(tool)}${lead.map((name) => ` <${name}>`).join("")} [--field value ...]`;
  const flags = Object.entries(properties)
    .map(([name, field]) => {
      const kind = typeof field.type === "string" ? field.type : "json";
      const need = required.includes(name) ? ", required" : "";
      return `  --${name} <${kind}${need}>  ${(field.description ?? "").split("\n")[0] ?? ""}`;
    })
    .join("\n");
  return [
    `${usage}\n\n${tool.description}`,
    flags ? `Fields:\n${flags}` : "",
    'Output is Markdown; add --json for the same answer as JSON, to read in a script. A value that is JSON (a list, an object, a number, true or false) is read as JSON. Set a field inside an object with a dotted flag, such as --input.kind user_manual. Long input can come as one JSON object on stdin: builder <tool> < "$TMPDIR/input.json"; flags then add to it.',
    tool.inputSchema
      ? `Full input schema:\n${JSON.stringify(tool.inputSchema)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The tools as the agent's prompt and `builder --help` list them: one line each. */
export function toolList(tools: readonly HostTool[]): string {
  return tools
    .map(
      (tool) =>
        `- builder ${commandName(tool)}: ${tool.description.split("\n")[0] ?? ""}`,
    )
    .join("\n");
}

function arrayExample(field: Field, value: unknown): string {
  if (field.items?.type === "object") {
    return typeof value === "object" && value !== null
      ? JSON.stringify([value])
      : "[{}]";
  }
  if (typeof value === "string") {
    const parts = value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    return JSON.stringify(parts.length > 0 ? parts : ["item-1", "item-2"]);
  }
  return JSON.stringify([value]);
}

/** Returns an actionable error with a copy-pasteable JSON array example when an array flag gets a non-array value. */
export function arrayFieldError(
  tool: HostTool,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const { properties = {} } = schemaOf(tool);
  for (const [name, field] of Object.entries(properties)) {
    if (field.type !== "array") continue;
    if (!Object.hasOwn(input, name)) continue;
    const value = input[name];
    if (value === undefined || Array.isArray(value)) continue;
    return `${name} must be a JSON array, for example: --${name} '${arrayExample(field, value)}'`;
  }
  return undefined;
}

const SUBCOMMAND_HINTS: Readonly<
  Record<string, readonly { tool: string; command: string }[]>
> = {
  status: [
    { tool: "set-plan", command: "builder set_plan" },
    { tool: "agents", command: "builder agents list" },
    { tool: "discover", command: 'builder discover --query "..."' },
  ],
  state: [
    { tool: "set-plan", command: "builder set_plan" },
    { tool: "agents", command: "builder agents list" },
    { tool: "discover", command: 'builder discover --query "..."' },
  ],
  progress: [
    { tool: "set-plan", command: "builder set_plan" },
    { tool: "agents", command: "builder agents list" },
  ],
  info: [
    { tool: "set-plan", command: "builder set_plan" },
    { tool: "agents", command: "builder agents list" },
    { tool: "discover", command: 'builder discover --query "..."' },
  ],
  run: [
    { tool: "execute", command: "builder execute <plugin> <action>" },
    { tool: "agents", command: 'builder agents start "<assignment>"' },
  ],
  exec: [{ tool: "execute", command: "builder execute <plugin> <action>" }],
  start: [
    { tool: "execute", command: "builder execute <plugin> <action>" },
    { tool: "agents", command: 'builder agents start "<assignment>"' },
  ],
  build: [{ tool: "execute", command: "builder execute <plugin> <action>" }],
  save: [{ tool: "files", command: "builder files save <path>" }],
  write: [{ tool: "files", command: "builder files save <path>" }],
  file: [{ tool: "files", command: "builder files save <path>" }],
  ask: [{ tool: "question", command: "builder question --questions '[...]'" }],
  secret: [{ tool: "secrets", command: "builder secrets list" }],
  rule: [{ tool: "rules", command: "builder rules list" }],
  agent: [{ tool: "agents", command: "builder agents list" }],
  skill: [
    { tool: "skills", command: "builder skills get <name>" },
    { tool: "discover", command: 'builder discover --query "..."' },
  ],
  tokens: [{ tool: "usage", command: "builder usage" }],
  cost: [{ tool: "usage", command: "builder usage" }],
};

const DEFAULT_HINTS = [
  { tool: "set-plan", command: "builder set_plan" },
  { tool: "agents", command: "builder agents list" },
  { tool: "discover", command: 'builder discover --query "..."' },
] as const;

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0] ?? 0;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const saved = prev[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(
        (prev[j] ?? 0) + 1,
        (prev[j - 1] ?? 0) + 1,
        diag + cost,
      );
      diag = saved;
    }
  }
  return prev[b.length] ?? 0;
}

/** Suggests the closest valid `builder` commands when an unknown subcommand is invoked. */
export function closestCommands(
  unknown: string,
  tools: readonly HostTool[],
): string[] {
  const available = new Set(tools.map(commandName));
  const lowered = unknown.toLowerCase();
  const suggestions: string[] = [];
  const add = (command: string) => {
    if (!suggestions.includes(command)) suggestions.push(command);
  };
  for (const hint of SUBCOMMAND_HINTS[lowered] ?? []) {
    if (available.has(hint.tool)) add(hint.command);
  }
  const fuzzy = [...available]
    .map((candidate) => ({
      candidate,
      distance: editDistance(lowered, candidate.toLowerCase()),
      contains:
        candidate.toLowerCase().includes(lowered) ||
        lowered.includes(candidate.toLowerCase()),
    }))
    .filter(({ distance, contains }) => contains || distance <= 2)
    .sort((left, right) => left.distance - right.distance);
  for (const { candidate } of fuzzy.slice(0, 3)) add(`builder ${candidate}`);
  if (suggestions.length === 0) {
    for (const hint of DEFAULT_HINTS) {
      if (available.has(hint.tool)) add(hint.command);
    }
  }
  return suggestions;
}

export type { HostTool, ToolResult };
