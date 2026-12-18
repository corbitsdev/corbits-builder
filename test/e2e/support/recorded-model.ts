import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type } from "arktype";

export type AgentRole =
  | "coordinator"
  | "designer"
  | "coder"
  | "presenter"
  | "writer"
  | "reviewer";

export const ToolResultExpectation = type({
  "+": "reject",
  callId: "string > 0",
  toolName: "string > 0",
  // Left out when either outcome is expected, such as which of two same-turn calls wins a race.
  "isError?": "boolean",
  "keys?": "string[]",
  "contains?": "string",
  "bind?": "Record<string, string>",
});
export type ToolResultExpectation = typeof ToolResultExpectation.infer;

export const ExchangeExpectation = type({
  "+": "reject",
  lastMessageRole: "'user' | 'tool'",
  "userTextContains?": "string",
  requiredTools: "string[]",
  toolResults: ToolResultExpectation.array(),
});
export type ExchangeExpectation = typeof ExchangeExpectation.infer;

// A fixture folder's scenario.json: the recorded runs, each with its turns in runs/<runKey>/.
const ScenarioManifest = type({
  "+": "reject",
  scenario: "string > 0",
  runs: type({
    "+": "reject",
    runKey: "string > 0",
    role: "string > 0",
  }).array(),
});

const ResponseHeaders = type("Record<string, string>");
const SSE_HEADERS = { "content-type": "text/event-stream; charset=utf-8" };

const OpenAIMessageContentPart = type({
  "type?": "string",
  "text?": "string",
});

export const OpenAIChatMessage = type({
  role: "string > 0",
  "content?": type("string")
    .or(OpenAIMessageContentPart.or("string").array())
    .or("null"),
  "tool_call_id?": "string",
  "tool_calls?": type({
    "id?": "string",
    "type?": "string",
    "function?": {
      "name?": "string",
      "arguments?": "string",
    },
  }).array(),
});
export type OpenAIChatMessage = typeof OpenAIChatMessage.infer;

export const OpenAIToolSpec = type({
  "type?": "string",
  "function?": {
    "name?": "string",
  },
});
export type OpenAIToolSpec = typeof OpenAIToolSpec.infer;

export const OpenAIChatRequest = type({
  "model?": "string",
  messages: OpenAIChatMessage.array(),
  "tools?": OpenAIToolSpec.array(),
});
export type OpenAIChatRequest = typeof OpenAIChatRequest.infer;

export const OpenAISseDelta = type({
  "role?": "'assistant'",
  "content?": "string",
  "tool_calls?": type({
    index: "number.integer >= 0",
    "id?": "string",
    function: {
      "name?": "string",
      arguments: "string",
    },
  }).array(),
});
export type OpenAISseDelta = typeof OpenAISseDelta.infer;

export const OpenAISseChunk = type({
  choices: type({
    index: "number.integer >= 0",
    delta: OpenAISseDelta,
    finish_reason: "'tool_calls' | 'stop' | null",
  }).array(),
  "usage?": {
    prompt_tokens: "number.integer >= 0",
    completion_tokens: "number.integer >= 0",
  },
});
export type OpenAISseChunk = typeof OpenAISseChunk.infer;

const JsonRecord = type("Record<string, unknown>");
const ScalarBindingValue = type("string | number");
const StringValue = type("string");

/** One model turn: the reply it streams, and what the request it answers must show. */
export type RecordedExchange = Readonly<{
  responseSse: string;
  // An event stream's unless the recording kept the provider's own.
  responseHeaders?: Readonly<Record<string, string>>;
  expect: ExchangeExpectation;
}>;

/** One run's turns, in order, served to the requests of its role. */
export type RecordedRunBundle = Readonly<{
  runKey: string;
  role: string;
  exchanges: readonly RecordedExchange[];
}>;

// What the model was sent last in one request: the person's or the host's message, or the results
// of the tool calls it made the turn before.
export type ModelReceived =
  | Readonly<{ user: string }>
  | Readonly<{
      toolResults: readonly Readonly<{
        callId: string;
        isError: boolean;
        text: string;
      }>[];
    }>;

/** One request the model answered or refused, in the order they arrived. */
export type ModelExchange = Readonly<{
  at: number;
  role: string;
  runKey?: string;
  index?: number;
  received: ModelReceived;
  // Every message of the request but the system prompt, as text, oldest first: what the model was
  // told, a carried-over conversation included.
  told: readonly string[];
  responseSse?: string;
  failure?: string;
}>;

export type RecordedModelServer = Readonly<{
  url: string;
  assertClean: () => void;
  firstFailure: () => Error | undefined;
  exchanges: () => readonly ModelExchange[];
  stop: () => Promise<void>;
}>;

/**
 * Called with the role of each request before it is answered: a response answers it in place of
 * the recorded turn, as a provider that refuses the role would; undefined serves the turn.
 */
export type BeforeReply = (role: AgentRole) => Promise<Response | undefined>;

function messageText(content: OpenAIChatMessage["content"]): string {
  if (content === undefined || content === null) return "";
  const direct = StringValue(content);
  if (!(direct instanceof type.errors)) return direct;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      const textPart = StringValue(part);
      if (!(textPart instanceof type.errors)) return textPart;
      const objPart = OpenAIMessageContentPart(part);
      if (!(objPart instanceof type.errors) && objPart.text) {
        return objPart.text;
      }
      return "";
    })
    .join("\n");
}

function receivedIn(messages: readonly OpenAIChatMessage[]): ModelReceived {
  const last = messages.at(-1);
  if (last?.role !== "tool") return { user: messageText(last?.content) };
  const trailing: OpenAIChatMessage[] = [];
  for (let i = messages.length - 1; i >= 0 && messages[i]!.role === "tool"; i--)
    trailing.unshift(messages[i]!);
  return {
    toolResults: trailing.map((message) => {
      const text = messageText(message.content);
      const isError =
        text.startsWith("<error>\n") && text.endsWith("\n</error>");
      return {
        callId: message.tool_call_id ?? "",
        isError,
        text: isError
          ? text.slice("<error>\n".length, -"\n</error>".length)
          : text,
      };
    }),
  };
}

function toldIn(messages: readonly OpenAIChatMessage[]): string[] {
  return messages
    .filter((message) => message.role !== "system")
    .map((message) =>
      [
        messageText(message.content),
        ...(message.tool_calls ?? []).map(
          (made) =>
            `${made.function?.name ?? ""} ${made.function?.arguments ?? ""}`,
        ),
      ]
        .filter((part) => part !== "")
        .join("\n"),
    );
}

function offeredToolNames(req: OpenAIChatRequest): string[] {
  if (!req.tools) return [];
  const names: string[] = [];
  for (const tool of req.tools) {
    if (tool.function?.name) {
      names.push(tool.function.name);
    }
  }
  return names;
}

export function classifyRole(
  req: OpenAIChatRequest,
  tools: ReadonlySet<string>,
): AgentRole | undefined {
  if (tools.has("execute")) return "coordinator";
  if (tools.has("check_design")) {
    return "designer";
  }
  if (tools.has("app_status") || tools.has("install_packages")) {
    return "coder";
  }
  if (tools.has("write_deck") || tools.has("file_package")) {
    return "presenter";
  }
  if (tools.has("write_artifact")) {
    return "writer";
  }
  const sys = req.messages.find((m) => m.role === "system");
  if (messageText(sys?.content).includes("document reviewer")) {
    return "reviewer";
  }
  return undefined;
}

function readPathValue(obj: unknown, dotPath: string): string | undefined {
  let cursor: unknown = obj;
  for (const part of dotPath.split(".")) {
    if (Array.isArray(cursor)) {
      const idx = Number(part);
      if (!Number.isInteger(idx)) return undefined;
      cursor = cursor[idx];
      continue;
    }
    const record = JsonRecord(cursor);
    if (record instanceof type.errors) return undefined;
    cursor = record[part];
  }
  const scalar = ScalarBindingValue(cursor);
  if (scalar instanceof type.errors) return undefined;
  return String(scalar);
}

function substituteBindings(
  sse: string,
  bindings: ReadonlyMap<string, string>,
  context: { runKey: string; exchange: number },
): string {
  return sse.replace(
    /\{\{bind:([a-zA-Z0-9_.:-]+)\}\}/g,
    (_match, key: string) => {
      const resolved = bindings.get(key);
      if (resolved === undefined) {
        const known =
          bindings.size > 0 ? [...bindings.keys()].join(", ") : "(none)";
        throw new Error(
          [
            `Recorded model binding missing`,
            `  run: ${context.runKey} (exchange ${context.exchange})`,
            `  missing placeholder: {{bind:${key}}}`,
            `  known bindings: ${known}`,
          ].join("\n"),
        );
      }
      return resolved;
    },
  );
}

/** The runs of a recorded fixture folder (test/fixtures/pipeline). */
export async function loadScenarioBundle(
  fixtureDir: string,
): Promise<readonly RecordedRunBundle[]> {
  const manifest = ScenarioManifest.assert(
    JSON.parse(await readFile(join(fixtureDir, "scenario.json"), "utf8")),
  );
  const runs: RecordedRunBundle[] = [];
  for (const { runKey, role } of manifest.runs) {
    const exchangesDir = join(fixtureDir, "runs", runKey, "exchanges");
    const exchangeDirs = (await readdir(exchangesDir)).sort(
      (a, b) => Number(a) - Number(b),
    );
    const exchanges: RecordedExchange[] = [];
    for (const dir of exchangeDirs) {
      const exchPath = join(exchangesDir, dir);
      const [responseSse, responseHeadersRaw, expectRaw] = await Promise.all([
        readFile(join(exchPath, "response.sse"), "utf8"),
        readFile(join(exchPath, "response-headers.json"), "utf8"),
        readFile(join(exchPath, "expect.json"), "utf8"),
      ]);
      exchanges.push({
        responseSse,
        responseHeaders: ResponseHeaders.assert(JSON.parse(responseHeadersRaw)),
        expect: ExchangeExpectation.assert(JSON.parse(expectRaw)),
      });
    }
    runs.push({ runKey, role, exchanges });
  }
  return runs;
}

/**
 * An OpenAI-compatible model server that answers each request with the next turn of a run of its
 * role, after checking the request shows what the turn expects; the first mismatch fails the run.
 */
export function startRecordedModelServer(
  runs: readonly RecordedRunBundle[],
  beforeReply?: BeforeReply,
): RecordedModelServer {
  const cursors = new Map<string, number>(runs.map((r) => [r.runKey, 0]));
  const bindings = new Map<string, string>();
  const log: ModelExchange[] = [];
  let failure: Error | undefined;

  function cursorFor(runKey: string): number {
    const value = cursors.get(runKey);
    if (value === undefined) {
      throw new Error(`Unknown recorded run "${runKey}"`);
    }
    return value;
  }

  function recordFailure(message: string): Error {
    const err = new Error(
      `${message}\n  update the fixture: test/AGENTS.md, "Recorded model fixtures"`,
    );
    if (!failure) failure = err;
    return err;
  }

  function selectRun(
    role: string,
    messages: readonly OpenAIChatMessage[],
  ): RecordedRunBundle {
    const candidates = runs.filter((r) => r.role === role);
    const assistantCount = messages.filter(
      (m) => m.role === "assistant",
    ).length;

    if (assistantCount === 0) {
      const unstarted = candidates.filter((r) => cursorFor(r.runKey) === 0);
      const lastMsg = messages.at(-1);
      const lastText = messageText(lastMsg?.content);
      const matched = unstarted.find((r) => {
        const first = r.exchanges[0];
        if (!first?.expect.userTextContains) return true;
        return lastText.includes(first.expect.userTextContains);
      });
      const picked = matched ?? unstarted[0];
      if (!picked) {
        throw recordFailure(
          [
            `Recorded model received an unexpected new "${role}" run`,
            `  last user message: ${JSON.stringify(lastText.slice(0, 200))}`,
          ].join("\n"),
        );
      }
      return picked;
    }

    const active = candidates.find((r) => {
      const cur = cursorFor(r.runKey);
      return cur > 0 && cur < r.exchanges.length && cur === assistantCount;
    });
    if (active) return active;

    const remaining = candidates.find(
      (r) => cursorFor(r.runKey) < r.exchanges.length,
    );
    if (!remaining) {
      throw recordFailure(
        [
          `Recorded model has no remaining exchanges for role "${role}"`,
          `  assistant turns in request: ${assistantCount}`,
        ].join("\n"),
      );
    }
    return remaining;
  }

  function verifyExpectation(
    run: RecordedRunBundle,
    index: number,
    req: OpenAIChatRequest,
    offered: ReadonlySet<string>,
  ): void {
    const exchange = run.exchanges[index]!;
    const messages = req.messages;
    const last = messages.at(-1);
    const actualRole = last ? last.role : "(none)";
    const ctx = [`  run: ${run.runKey}`, `  exchange: ${index}`].join("\n");

    if (actualRole !== exchange.expect.lastMessageRole) {
      throw recordFailure(
        `Recorded model request role mismatch:\n${ctx}\n  expected lastMessageRole: ${exchange.expect.lastMessageRole}\n  actual lastMessageRole: ${actualRole}`,
      );
    }

    for (const requiredTool of exchange.expect.requiredTools) {
      if (!offered.has(requiredTool)) {
        throw recordFailure(
          `Recorded model missing required tool "${requiredTool}":\n${ctx}\n  offered tools: ${[...offered].sort().join(", ")}`,
        );
      }
    }

    if (
      exchange.expect.lastMessageRole === "user" &&
      exchange.expect.userTextContains
    ) {
      const text = messageText(last?.content);
      if (!text.includes(exchange.expect.userTextContains)) {
        throw recordFailure(
          `Recorded model user prompt mismatch:\n${ctx}\n  expected substring: ${JSON.stringify(exchange.expect.userTextContains)}\n  actual text: ${JSON.stringify(text.slice(0, 300))}`,
        );
      }
    }

    if (exchange.expect.toolResults.length > 0) {
      const trailingTools: OpenAIChatMessage[] = [];
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const msg = messages[i]!;
        if (msg.role === "tool") {
          trailingTools.unshift(msg);
        } else {
          break;
        }
      }

      if (trailingTools.length !== exchange.expect.toolResults.length) {
        throw recordFailure(
          `Recorded model tool result count mismatch:\n${ctx}\n  expected: ${exchange.expect.toolResults.length} (${exchange.expect.toolResults.map((t) => `${t.toolName}:${t.callId}`).join(", ")})\n  actual: ${trailingTools.length} (${trailingTools.map((t) => t.tool_call_id).join(", ")})`,
        );
      }

      for (const expected of exchange.expect.toolResults) {
        const actual = trailingTools.find(
          (m) => m.tool_call_id === expected.callId,
        );
        if (!actual) {
          throw recordFailure(
            `Recorded model missing tool result for callId "${expected.callId}" (${expected.toolName}):\n${ctx}\n  actual tool_call_ids: ${trailingTools.map((t) => t.tool_call_id).join(", ")}`,
          );
        }
        const rawText = messageText(actual.content);
        const actualIsError =
          rawText.startsWith("<error>\n") && rawText.endsWith("\n</error>");
        const unwrapped = actualIsError
          ? rawText.slice("<error>\n".length, -"\n</error>".length)
          : rawText;

        if (
          expected.isError !== undefined &&
          actualIsError !== expected.isError
        ) {
          throw recordFailure(
            `Recorded model tool result isError mismatch for ${expected.toolName} (${expected.callId}):\n${ctx}\n  expected isError: ${expected.isError}\n  actual isError: ${actualIsError}\n  actual content: ${unwrapped.slice(0, 2000)}`,
          );
        }

        if (expected.contains && !unwrapped.includes(expected.contains)) {
          throw recordFailure(
            `Recorded model tool result content mismatch for ${expected.toolName} (${expected.callId}):\n${ctx}\n  expected substring: ${JSON.stringify(expected.contains)}\n  actual content: ${JSON.stringify(unwrapped.slice(0, 2000))}`,
          );
        }

        if (expected.keys || expected.bind) {
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(unwrapped);
          } catch (cause) {
            throw recordFailure(
              `Recorded model expected JSON tool result for ${expected.toolName} (${expected.callId}, ${String(cause)}):\n${ctx}\n  actual content: ${JSON.stringify(unwrapped.slice(0, 2000))}`,
            );
          }
          if (expected.keys && expected.keys.length > 0) {
            const obj = JsonRecord(parsedJson);
            if (obj instanceof type.errors || Array.isArray(parsedJson)) {
              throw recordFailure(
                `Recorded model expected JSON object for ${expected.toolName} (${expected.callId}):\n${ctx}\n  actual content: ${JSON.stringify(unwrapped.slice(0, 400))}`,
              );
            }
            for (const key of expected.keys) {
              if (!(key in obj)) {
                throw recordFailure(
                  `Recorded model tool result missing key "${key}" for ${expected.toolName} (${expected.callId}):\n${ctx}\n  expected keys: ${expected.keys.join(", ")}\n  actual keys: ${Object.keys(obj).join(", ")}`,
                );
              }
            }
          }
          if (expected.bind) {
            for (const [bindName, jsonPath] of Object.entries(expected.bind)) {
              const val = readPathValue(parsedJson, jsonPath);
              if (val === undefined) {
                throw recordFailure(
                  `Recorded model could not extract binding "${bindName}" at path "${jsonPath}" from ${expected.toolName} (${expected.callId}):\n${ctx}\n  actual JSON: ${unwrapped.slice(0, 400)}`,
                );
              }
              bindings.set(bindName, val);
            }
          }
        }
      }
    }
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname.endsWith("/models")) {
        return Response.json({
          object: "list",
          data: [{ id: "recorded-replay", object: "model" }],
        });
      }
      if (
        request.method !== "POST" ||
        !url.pathname.endsWith("/chat/completions")
      ) {
        return new Response("not found", { status: 404 });
      }
      let role = "unknown";
      let received: ModelReceived = { user: "" };
      let told: string[] = [];
      try {
        const parsedBody = OpenAIChatRequest(await request.json());
        if (parsedBody instanceof type.errors) {
          throw recordFailure(
            `Recorded model received invalid OpenAI chat request: ${parsedBody.summary}`,
          );
        }
        received = receivedIn(parsedBody.messages);
        told = toldIn(parsedBody.messages);
        const offered = new Set(offeredToolNames(parsedBody));
        const classified = classifyRole(parsedBody, offered);
        if (!classified) {
          throw recordFailure(
            `Recorded model could not classify role from tools [${[...offered].join(", ")}]`,
          );
        }
        role = classified;
        const answered = await beforeReply?.(classified);
        if (answered !== undefined) return answered;
        const run = selectRun(role, parsedBody.messages);
        const cursor = cursorFor(run.runKey);
        const exchange = run.exchanges[cursor];
        if (!exchange) {
          throw recordFailure(
            `Recorded model exhausted exchanges for run "${run.runKey}" at index ${cursor}`,
          );
        }
        verifyExpectation(run, cursor, parsedBody, offered);
        const sse = substituteBindings(exchange.responseSse, bindings, {
          runKey: run.runKey,
          exchange: cursor,
        });
        cursors.set(run.runKey, cursor + 1);
        log.push({
          at: Date.now(),
          role,
          runKey: run.runKey,
          index: cursor,
          received,
          told,
          responseSse: sse,
        });
        return new Response(sse, {
          headers: exchange.responseHeaders ?? SSE_HEADERS,
        });
      } catch (error) {
        const err =
          error instanceof Error ? error : recordFailure(String(error));
        if (!failure) failure = err;
        log.push({
          at: Date.now(),
          role,
          received,
          told,
          failure: err.message,
        });
        return Response.json(
          { error: { message: err.message, type: "recorded_model_mismatch" } },
          { status: 500 },
        );
      }
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    firstFailure: () => failure,
    exchanges: () => log,
    assertClean: () => {
      if (failure) throw failure;
      const unconsumed: string[] = [];
      for (const run of runs) {
        const used = cursorFor(run.runKey);
        if (used !== run.exchanges.length) {
          unconsumed.push(
            `${run.runKey}: consumed ${used}/${run.exchanges.length}`,
          );
        }
      }
      if (unconsumed.length > 0) {
        throw new Error(
          `Recorded model has unconsumed exchanges:\n  ${unconsumed.join("\n  ")}`,
        );
      }
    },
    stop: async () => {
      await server.stop(true);
    },
  };
}

/** How many pieces a reply's text, and each tool call's arguments, stream in. */
export type SsePieces = Readonly<{
  textPieces: number;
  argumentPieces: number;
}>;

function pieces(value: string, count: number): string[] {
  if (value.length === 0) return [""];
  const size = Math.ceil(value.length / count);
  const out: string[] = [];
  for (let at = 0; at < value.length; at += size)
    out.push(value.slice(at, at + size));
  return out;
}

/** A reply as an OpenAI-compatible chat stream, its text and each call's arguments in pieces. */
export function formatOpenAISseResponse(
  turn: {
    text?: string;
    toolCalls?: readonly {
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }[];
  },
  streaming: SsePieces = { textPieces: 1, argumentPieces: 1 },
): string {
  const chunk = (
    delta: OpenAISseDelta,
    finish: "tool_calls" | "stop" | null = null,
  ): OpenAISseChunk => ({
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const chunks: OpenAISseChunk[] = [chunk({ role: "assistant" })];
  if (turn.text)
    for (const content of pieces(turn.text, streaming.textPieces))
      chunks.push(chunk({ content }));
  const calls = turn.toolCalls ?? [];
  calls.forEach((call, index) => {
    chunks.push(
      chunk({
        tool_calls: [
          { index, id: call.id, function: { name: call.name, arguments: "" } },
        ],
      }),
    );
    for (const fragment of pieces(
      JSON.stringify(call.arguments),
      streaming.argumentPieces,
    ))
      chunks.push(
        chunk({ tool_calls: [{ index, function: { arguments: fragment } }] }),
      );
  });
  chunks.push(chunk({}, calls.length > 0 ? "tool_calls" : "stop"));
  chunks.push({
    choices: [],
    usage: { prompt_tokens: 120, completion_tokens: 60 },
  });
  return `${chunks.map((c) => `data: ${JSON.stringify(OpenAISseChunk.assert(c))}\n\n`).join("")}data: [DONE]\n\n`;
}
