import { expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { ConversationTurn, createBlobReader } from "@intx/types/runtime";
import type { ReactorState } from "@intx/types/runtime";
import {
  cacheAwareCompaction,
  resumeHistory,
  SHELL_OUTPUT_CHARS,
  trimHistory,
  trimShellOutput,
} from "./index.ts";

const state: ReactorState = {
  turns: [],
  activeForks: [],
  pendingOperations: [],
  activeGates: [],
  tokenUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, thinking: 0 },
  lastCycleUsage: null,
  lastCycleSource: null,
  sessionId: "session",
};

const ran = (
  callId: string,
  output: string,
  timestamp: number,
): ConversationTurn[] => [
  {
    role: "assistant",
    content: [
      {
        type: "tool_call",
        id: callId,
        name: "run_shell",
        arguments: { command: "check-app" },
      },
    ],
    timestamp,
  },
  {
    role: "user",
    content: [
      {
        type: "tool_result",
        callId,
        content: [{ type: "text", text: output }],
      },
    ],
    timestamp: timestamp + 1,
  },
];

const notes = (turns: ConversationTurn[]) =>
  turns
    .flatMap((turn) => turn.content)
    .flatMap((block) => {
      if (block.type === "tool_result" && block.content[0]?.type === "text") {
        return [block.content[0].text];
      }
      return [];
    });

test("a trimmed tool result's note points at its whole output, saved where read_file finds it", async () => {
  // Gemini numbers calls from 0 in every response, so two results share the call id "0".
  const first = `check failed: 1 problem(s)${"\n✗ a rule".repeat(200)}`;
  const second = `check passed: built, started${"\n✓ a rule".repeat(200)}`;
  const spilled = `${"x".repeat(700)}\n[Tool output truncated: omitted 9000 chars. Full output available at tool-output:///0 -- use read_file with that URI to see the rest.]`;
  const { output: turns, blobs } = await trimHistory(1).apply(
    [
      {
        role: "user",
        content: [{ type: "text", text: "Build the app." }],
        timestamp: 0,
      },
      ...ran("0", first, 10),
      ...ran("0", second, 20),
      ...ran("0", spilled, 30),
    ],
    { state, trigger: "context" },
  );

  if (!blobs) throw new Error("trim_saved_nothing");
  const saved = new Map(blobs.map((blob) => [blob.key, blob.bytes]));
  const reader = createBlobReader({
    readBlob: async (key) => {
      const bytes = saved.get(key);
      if (!bytes) throw new Error(`no blob ${key}`);
      return bytes;
    },
  });
  const [firstNote, secondNote, spilledNote] = notes(turns);
  const readBack = async (note = "") => {
    expect(note.length).toBeLessThan(600);
    const uri = note.match(/tool-output:\/\/\/\S+/)?.[0];
    if (!uri) throw new Error(`note_without_uri: ${note}`);
    return new TextDecoder().decode(await reader.read(uri));
  };
  expect(await readBack(firstNote)).toBe(first);
  expect(await readBack(secondNote)).toBe(second);
  // The size cap keyed its spill by the bare id "0", which a later spill overwrites.
  expect(await readBack(spilledNote)).toBe(spilled);
  expect(blobs).toHaveLength(3);
});

const task: ConversationTurn = {
  role: "user",
  content: [{ type: "text", text: "Build the app." }],
  timestamp: 0,
};

const used = (
  callId: string,
  name: string,
  args: Record<string, unknown>,
  output: string,
  timestamp: number,
  extra?: { isError?: true; detail?: unknown },
): ConversationTurn[] => [
  {
    role: "assistant",
    content: [
      { type: "thinking", thinking: "Next step." },
      { type: "tool_call", id: callId, name, arguments: args },
    ],
    timestamp,
  },
  {
    role: "user",
    content: [
      {
        type: "tool_result",
        callId,
        content: [{ type: "text", text: output }],
        ...extra,
      },
    ],
    timestamp: timestamp + 1,
  },
];

const resultOf = (turns: ConversationTurn[], index: number) => {
  const block = turns[index]?.content.find(
    (each) => each.type === "tool_result",
  );
  if (block?.type !== "tool_result") throw new Error(`no_result_at_${index}`);
  const [first] = block.content;
  if (first?.type !== "text") throw new Error(`no_text_at_${index}`);
  return { text: first.text, detail: block.detail };
};

const toolBlocks = (turns: ConversationTurn[]) =>
  turns.flatMap((turn) =>
    turn.content.flatMap((block) => {
      if (block.type === "tool_call") return [`call ${block.id}`];
      if (block.type === "tool_result") return [`result ${block.callId}`];
      return [];
    }),
  );

const compact = async (inputTokens: number, turns: ConversationTurn[]) => {
  const { output, record, blobs } = await trimHistory(inputTokens).apply(
    turns,
    { state, trigger: "context" },
  );
  return { output, decisions: record.decisions, blobs };
};

test("a later write or identical read replaces what came before it for the same file, and nothing else", async () => {
  const stale = `old app${"\nconst a = 1;".repeat(100)}`;
  const fresh = `new app${"\nconst a = 2;".repeat(100)}`;
  const range = `lines${"\nconst b = 1;".repeat(100)}`;
  const other = `other${"\nconst c = 1;".repeat(100)}`;
  const turns = [
    task,
    ...used("a", "read_file", { path: "./src/app.ts" }, stale, 10),
    ...used("b", "read_file", { path: "src/lib.ts", offset: 5 }, range, 20),
    ...used("c", "read_file", { path: "src/other.ts" }, other, 30),
    ...used(
      "d",
      "write_file",
      { path: "src/app.ts", content: fresh },
      "ok",
      40,
    ),
    ...used("e", "read_file", { path: "src/lib.ts" }, range, 50),
    ...used(
      "f",
      "write_file",
      { path: "src/other.ts" },
      "content_missing",
      60,
      {
        isError: true,
      },
    ),
    ...used("g", "read_file", { path: "src/lib.ts" }, range, 70),
  ];

  const { output, decisions, blobs } = await compact(1_000_000, turns);

  expect(resultOf(output, 2).text.length).toBeLessThan(600);
  expect(resultOf(output, 10).text.length).toBeLessThan(600);
  // A read of another range, a file whose later write failed, and the newest of each stay whole.
  expect(resultOf(output, 4).text).toBe(range);
  expect(resultOf(output, 6).text).toBe(other);
  expect(resultOf(output, 14).text).toBe(range);
  expect(output[7]?.content).toContainEqual(turns[7]?.content[1]);
  expect(decisions["supersededResults"]).toBe(2);
  expect(blobs).toEqual([]);
  expect(toolBlocks(output)).toEqual(toolBlocks(turns));
});

test("a later edit replaces the earlier read and write of the same file, unless the edit failed or the read is an input spec", async () => {
  const stale = `old app${"\nconst a = 1;".repeat(100)}`;
  const spec = `# Requirements${"\n- the app lists invoices".repeat(80)}`;
  const edit = (path: string) => ({
    path,
    old_string: "const a = 1;",
    new_string: "const a = 2;",
  });
  const turns = [
    task,
    ...used(
      "a",
      "write_file",
      { path: "src/app.ts", content: stale },
      "ok",
      10,
    ),
    ...used("b", "read_file", { path: "src/app.ts" }, stale, 20),
    ...used("c", "read_file", { path: "src/lib.ts" }, stale, 30),
    ...used("d", "read_file", { path: ".inputs/requirements.md" }, spec, 40),
    ...used("e", "edit_file", edit("./src/app.ts"), "ok", 50),
    ...used("f", "edit_file", edit("src/lib.ts"), "no_match", 60, {
      isError: true,
    }),
    ...used("g", "edit_file", edit(".inputs/requirements.md"), "ok", 70),
  ];

  const { output, decisions } = await compact(1_000_000, turns);

  expect(output[1]?.content).not.toContainEqual(turns[1]?.content[1]);
  expect(resultOf(output, 4).text).toBe(
    "[superseded by a later edit_file of src/app.ts, not kept after compaction]",
  );
  expect(resultOf(output, 6).text).toBe(stale);
  expect(resultOf(output, 8).text).toBe(spec);
  expect(decisions["supersededResults"]).toBe(1);
  expect(toolBlocks(output)).toEqual(toolBlocks(turns));
});

test("a later read of the same view replaces an earlier one, however its path and arguments were written", async () => {
  const stale = `old app${"\nconst a = 1;".repeat(100)}`;
  const fresh = `new app${"\nconst a = 2;".repeat(100)}`;
  const turns = [
    task,
    ...used("a", "read_file", { path: "./src/foo.ts" }, stale, 10),
    ...used("b", "read_file", { path: "src/foo.ts" }, fresh, 20),
    ...used("c", "read_file", { offset: 5, path: "src/bar.ts" }, stale, 30),
    ...used("d", "read_file", { path: "src//bar.ts", offset: 5 }, fresh, 40),
  ];

  const { output, decisions } = await compact(1_000_000, turns);

  expect(resultOf(output, 2).text.length).toBeLessThan(600);
  expect(resultOf(output, 4).text).toBe(fresh);
  expect(resultOf(output, 6).text.length).toBeLessThan(600);
  expect(resultOf(output, 8).text).toBe(fresh);
  expect(decisions["supersededResults"]).toBe(2);
});

test("a superseded result too short to replace is kept and not counted as superseded", async () => {
  const long = `old app${"\nconst a = 1;".repeat(100)}`;
  const turns = [
    task,
    ...used("a", "read_file", { path: "src/app.ts" }, "const a = 1;", 10),
    ...used("b", "read_file", { path: "src/lib.ts" }, long, 20),
    ...used("c", "write_file", { path: "src/app.ts", content: long }, "ok", 30),
    ...used("d", "write_file", { path: "src/app.ts", content: long }, "ok", 40),
    ...used("e", "read_file", { path: "src/lib.ts" }, long, 50),
  ];

  const { output, decisions } = await compact(1_000_000, turns);

  expect(resultOf(output, 2).text).toBe("const a = 1;");
  expect(resultOf(output, 6).text).toBe("ok");
  expect(resultOf(output, 4).text.length).toBeLessThan(600);
  expect(decisions["supersededResults"]).toBe(1);
});

test("a check failure is dropped once a later check passes, and keeps the verdict the director reads", async () => {
  const failure = `check failed: 3 problem(s)${"\n✗ a rule".repeat(200)}`;
  const check = { command: "check-stack" };
  const turns = [
    task,
    ...used("a", "run_shell", check, failure, 10, {
      detail: { checkPassed: false },
    }),
    ...used("b", "run_shell", check, "check passed", 20, {
      detail: { checkPassed: true },
    }),
    ...used("c", "run_shell", check, failure, 30, {
      detail: { checkPassed: false },
    }),
  ];

  const { output } = await compact(1_000_000, turns);

  expect(resultOf(output, 2).text.length).toBeLessThan(600);
  expect(resultOf(output, 2).detail).toEqual({ checkPassed: false });
  expect(resultOf(output, 6).text).toBe(failure);
  expect(toolBlocks(output)).toEqual(toolBlocks(turns));
});

test("only the two newest assistant turns keep their reasoning", async () => {
  const turns = [
    task,
    ...used("a", "run_shell", { command: "ls" }, "a.ts", 10),
    ...used("b", "run_shell", { command: "ls" }, "a.ts", 20),
    ...used("c", "run_shell", { command: "ls" }, "a.ts", 30),
  ];

  const { output } = await compact(1_000_000, turns);

  expect(
    output.map(
      (turn) =>
        turn.content.filter((block) => block.type === "thinking").length,
    ),
  ).toEqual([0, 0, 0, 1, 0, 1, 0]);
});

test("an input spec outlives the turns around it, and is trimmed to a saved result only when it cannot fit", async () => {
  const spec = `# Requirements${"\n- the app lists invoices".repeat(80)}`;
  const log = `built${"\nchunk written".repeat(400)}`;
  const turns = [
    task,
    ...used("a", "read_file", { path: ".inputs/requirements.md" }, spec, 10),
    ...used("b", "run_shell", { command: "bun run build" }, log, 20),
    ...used("c", "run_shell", { command: "bun run build" }, log, 30),
    ...used("d", "run_shell", { command: "bun run build" }, log, 40),
  ];

  const roomy = await compact(8_000, turns);
  expect(resultOf(roomy.output, 2).text).toBe(spec);
  expect(resultOf(roomy.output, 4).text.length).toBeLessThan(600);
  expect(resultOf(roomy.output, 8).text).toBe(log);
  expect(roomy.decisions["pinnedSpecs"]).toBe(1);
  expect(toolBlocks(roomy.output)).toEqual(toolBlocks(turns));

  const tight = await compact(1, turns);
  expect(resultOf(tight.output, 2).text.length).toBeLessThan(600);
  expect(
    tight.blobs?.map((blob) => new TextDecoder().decode(blob.bytes)),
  ).toContain(spec);
});

test("an older input spec that fits stays whole when a newer one does not fit", async () => {
  const small = `# Requirements${"\n- the app lists invoices".repeat(80)}`;
  const large = `# Design${"\n- a table of invoices".repeat(1_000)}`;
  const turns = [
    task,
    ...used("a", "read_file", { path: ".inputs/requirements.md" }, small, 10),
    ...used("b", "read_file", { path: ".inputs/design.md" }, large, 20),
  ];

  const { output, decisions, blobs } = await compact(4_000, turns);

  expect(resultOf(output, 2).text).toBe(small);
  expect(decisions["pinnedSpecs"]).toBe(1);
  expect(blobs?.map((blob) => new TextDecoder().decode(blob.bytes))).toContain(
    large,
  );
});

test("an input spec that was read and then rewritten is still kept or saved", async () => {
  const spec = `# Requirements${"\n- the app lists invoices".repeat(80)}`;
  const rewritten = `# Requirements${"\n- the app lists receipts".repeat(80)}`;
  const path = ".inputs/requirements.md";
  const turns = [
    task,
    ...used("a", "read_file", { path }, spec, 10),
    ...used("b", "write_file", { path, content: rewritten }, "ok", 20),
  ];

  const { output, blobs } = await compact(2_000, turns);

  const saved = blobs?.map((blob) => new TextDecoder().decode(blob.bytes));
  expect([resultOf(output, 2).text, saved].flat()).toContain(spec);
});

test("a long shell output keeps its first line, its error lines and its tail under the cap, and saves the whole", () => {
  const noise = Array.from(
    { length: 800 },
    (_, index) => `\u001b[32mcompiled\u001b[0m module ${index}`,
  );
  const tail = Array.from({ length: 120 }, (_, index) => `summary ${index}`);
  const failure = "src/app.ts(4,2): error TS2304: Cannot find name 'x'.";
  const output = [
    "exit code 2",
    ...noise.slice(0, 400),
    `\u001b[31m${failure}\u001b[0m`,
    ...noise.slice(400),
    ...tail,
  ].join("\n");

  const { content, blob } = trimShellOutput(output, "shell-key");

  const lines = content.split("\n");
  expect(content.length).toBeLessThanOrEqual(SHELL_OUTPUT_CHARS);
  expect(lines[0]).toBe("exit code 2");
  expect(lines).toContain(failure);
  expect(lines.slice(-121, -1)).toEqual(tail);
  expect(lines.at(-1)).toContain("tool-output:///shell-key");
  expect(blob?.key).toBe("shell-key");
  expect(new TextDecoder().decode(blob?.bytes)).toBe(
    stripVTControlCharacters(output),
  );
});

test("a shell output is never returned over the cap, and a short one is returned as it is", () => {
  const oneLine = "x".repeat(50_000);
  const allErrors = "error: it broke\n".repeat(5_000);
  for (const output of [oneLine, allErrors]) {
    const { content, blob } = trimShellOutput(output, "shell-key");
    expect(content.length).toBeLessThanOrEqual(SHELL_OUTPUT_CHARS);
    expect(new TextDecoder().decode(blob?.bytes)).toBe(output);
  }

  const short = `\u001b[31mfailed\u001b[0m${"\nline".repeat(1_500)}`;
  expect(trimShellOutput(short, "shell-key")).toEqual({
    content: short,
    blob: undefined,
  });
});

const usage = (prompt: number, provider?: string) => {
  // google-genai counts the cached part inside input; the other adapters count it apart.
  if (provider === "google-genai") {
    return { input: prompt, cacheRead: prompt - 3_000, cacheWrite: 0 };
  }
  return { input: 1_000, cacheRead: prompt - 3_000, cacheWrite: 2_000 };
};
const MINUTE_MS = 60_000;
const LIMIT = 600_000;

test("a warm cache is left alone until the prompt passes its provider's soft cap", () => {
  const { shouldCompact } = cacheAwareCompaction("short", LIMIT);
  for (const [provider, softCap] of [
    ["anthropic", 170_000],
    ["openai-responses", 220_000],
    ["codex", 220_000],
    ["xai", 180_000],
    ["google-genai", 180_000],
  ] as const) {
    const warm = { provider, model: "model", idleMs: MINUTE_MS, limit: LIMIT };
    expect([
      provider,
      shouldCompact({ ...warm, usage: usage(softCap, provider) }),
    ]).toEqual([provider, undefined]);
    expect(
      shouldCompact({ ...warm, usage: usage(softCap + 1, provider) }),
    ).toBeDefined();
  }
});

test("a google-genai prompt counts its cached tokens once", () => {
  const { shouldCompact } = cacheAwareCompaction("short", LIMIT);
  const warm = {
    provider: "google-genai",
    model: "model",
    idleMs: MINUTE_MS,
    limit: LIMIT,
  };
  const cached = { cacheRead: 40_000, cacheWrite: 0 };
  expect(
    shouldCompact({ ...warm, usage: { input: 150_000, ...cached } }),
  ).toBeUndefined();
  expect(
    shouldCompact({ ...warm, usage: { input: 180_001, ...cached } }),
  ).toBeDefined();
});

test("a cold cache compacts a prompt of 15,000 tokens or more, by each provider's cache lifetime", () => {
  const cold = (
    retention: "short" | "long",
    provider: string,
    minutes: number,
    prompt = 15_000,
  ) =>
    cacheAwareCompaction(retention, LIMIT).shouldCompact({
      provider,
      model: "model",
      idleMs: minutes * MINUTE_MS,
      limit: LIMIT,
      usage: usage(prompt, provider),
    }) !== undefined;

  for (const [retention, provider, minutes] of [
    ["short", "anthropic", 5],
    ["long", "anthropic", 60],
    ["short", "openai-responses", 10],
    ["long", "codex", 24 * 60],
    ["short", "xai", 5],
    ["long", "xai", 5],
    ["short", "google-genai", 5],
  ] as const) {
    expect([provider, retention, cold(retention, provider, minutes)]).toEqual([
      provider,
      retention,
      true,
    ]);
    expect([
      provider,
      retention,
      cold(retention, provider, minutes - 1),
    ]).toEqual([provider, retention, false]);
  }
  expect(cold("short", "anthropic", 600, 14_999)).toBe(false);
});

test("a soft cap holds past the director's limit, and gives way only to a window with less input room", () => {
  const openai = {
    provider: "openai-responses",
    model: "gpt-6.1-sol",
    idleMs: 0,
    limit: Math.floor(272_000 * 0.6),
  };
  const wide = cacheAwareCompaction("short", 240_000);
  expect(
    wide.shouldCompact({ ...openai, usage: usage(220_000) }),
  ).toBeUndefined();
  expect(
    wide.shouldCompact({ ...openai, usage: usage(220_001) }),
  ).toBeDefined();

  const anthropic = {
    provider: "anthropic",
    model: "model",
    idleMs: 0,
    limit: 150_000,
  };
  const narrow = cacheAwareCompaction("short", 100_000);
  expect(
    narrow.shouldCompact({ ...anthropic, usage: usage(100_000) }),
  ).toBeUndefined();
  expect(
    narrow.shouldCompact({ ...anthropic, usage: usage(100_001) }),
  ).toBeDefined();
});

test("an adapter without a cache record compacts at the director's limit only", () => {
  const { shouldCompact } = cacheAwareCompaction("short", LIMIT);
  const day = 24 * 60 * MINUTE_MS;
  const unknown = {
    provider: "openai-compatible",
    model: "model",
    idleMs: day,
    limit: LIMIT,
  };
  expect(shouldCompact({ ...unknown, usage: usage(LIMIT) })).toBeUndefined();
  expect(shouldCompact({ ...unknown, usage: usage(LIMIT + 1) })).toBeDefined();
  expect(shouldCompact({ ...unknown, usage: undefined })).toBeUndefined();
});

test("a Grok model on the OpenAI Responses adapter compacts by xAI's cap and cache lifetime, not OpenAI's", () => {
  const { shouldCompact } = cacheAwareCompaction("short", LIMIT);
  const served = (model: string, prompt: number, minutes: number) =>
    shouldCompact({
      provider: "openai-responses",
      model,
      idleMs: minutes * MINUTE_MS,
      limit: LIMIT,
      usage: usage(prompt),
    });

  expect(served("grok-4.7", 180_000, 0)).toBeUndefined();
  expect(served("grok-4.7", 190_000, 0)).toBeDefined();
  expect(served("gpt-6.1-sol", 190_000, 0)).toBeUndefined();
  expect(served("grok-4.6", 15_000, 5)).toBeDefined();
  expect(served("gpt-6.1-sol", 15_000, 5)).toBeUndefined();
});

test("a prompt over the cap of a small window compacts, however few tokens it holds", () => {
  const custom = {
    provider: "openai-compatible",
    model: "model",
    idleMs: 0,
    limit: 8_000,
  };
  const { shouldCompact } = cacheAwareCompaction("short", 12_000);
  expect(shouldCompact({ ...custom, usage: usage(8_000) })).toBeUndefined();
  expect(shouldCompact({ ...custom, usage: usage(8_001) })).toBeDefined();

  const cached = {
    provider: "anthropic",
    model: "model",
    idleMs: 0,
    limit: 8_000,
  };
  expect(shouldCompact({ ...cached, usage: usage(12_000) })).toBeUndefined();
  expect(shouldCompact({ ...cached, usage: usage(12_001) })).toBeDefined();
});

test("history compacted past a provider's soft cap ends under that cap, so the next turn does not compact again", async () => {
  const log = `built${"\nchunk written".repeat(5_000)}`;
  const turns = [
    task,
    ...Array.from({ length: 12 }, (_, index) =>
      used(`${index}`, "run_shell", { command: "bun run build" }, log, index),
    ).flat(),
  ];
  const served = (provider: string) => ({
    state: {
      ...state,
      lastCycleSource: { sourceId: "source", provider, model: "model" },
    },
    trigger: "context",
  });
  const { apply } = trimHistory(872_000);

  const capped = await apply(turns, served("anthropic"));
  expect(capped.record.decisions["tokensBefore"]).toBeGreaterThan(170_000);
  expect(capped.record.decisions["tokensAfter"]).toBeLessThan(170_000);
  expect(toolBlocks(capped.output)).toEqual(toolBlocks(turns));

  const uncapped = await apply(turns, served("openai-compatible"));
  expect(resultOf(capped.output, 2).text.length).toBeLessThan(600);
  expect(resultOf(uncapped.output, 2).text).toBe(log);
});

test("the only error line of a shell output is kept when long lines after it push it out of the tail", () => {
  const failure = "src/app.ts(4,2): error TS2304: Cannot find name 'x'.";
  const output = [
    "exit code 2",
    ...Array.from({ length: 100 }, (_, index) => `compiled module ${index}`),
    failure,
    ...Array.from({ length: 50 }, (_, index) => `${index} `.padEnd(300, "x")),
  ].join("\n");

  const { content } = trimShellOutput(output, "shell-key");

  const lines = content.split("\n");
  expect(content.length).toBeLessThanOrEqual(SHELL_OUTPUT_CHARS);
  expect(lines[0]).toBe("exit code 2");
  expect(lines).toContain(failure);
  expect(lines.at(-2)).toBe(`${"49 ".padEnd(240, "x")}…`);
});

test("the error line nearest the tail of a shell output is kept when earlier error lines fill the room", () => {
  const earlier = Array.from({ length: 30 }, (_, index) =>
    `cannot resolve module ${index} `.padEnd(200, "x"),
  );
  const nearest = "src/app.ts(4,2): error TS2304: Cannot find name 'x'.";
  const tail = Array.from({ length: 120 }, (_, index) => `summary ${index}`);
  const output = [
    "exit code 2",
    ...Array.from({ length: 200 }, (_, index) => `compiled module ${index}`),
    ...earlier,
    nearest,
    ...tail,
  ].join("\n");

  const { content } = trimShellOutput(output, "shell-key");

  const lines = content.split("\n");
  expect(content.length).toBeLessThanOrEqual(SHELL_OUTPUT_CHARS);
  expect(lines[0]).toBe("exit code 2");
  expect(lines.slice(-121, -1)).toEqual(tail);
  expect(lines).not.toContain(earlier[0]);
  const kept = lines.indexOf(nearest);
  expect(kept).toBeGreaterThan(0);
  expect(lines[kept - 1]).toBe(earlier[29]);
});

const asked = (text: string, timestamp: number): ConversationTurn => ({
  role: "user",
  content: [{ type: "text", text }],
  timestamp,
});

const replied = (text: string, timestamp: number): ConversationTurn => ({
  role: "assistant",
  content: [
    { type: "thinking", thinking: "weighing it", signature: "signed" },
    { type: "text", text },
  ],
  timestamp,
});

test("a resumed history keeps no reasoning, no long result and no pointer to a result another run saved", () => {
  const long = "x".repeat(700);
  const pointer =
    "[900 characters of an earlier result, not kept after compaction; read_file tool-output:///trimmed-5-0 returns it]";
  const turns = resumeHistory(
    [
      asked("Build the app.", 0),
      ...ran("a", long, 10),
      ...ran("b", pointer, 20),
      ...ran("c", "check passed", 30),
      replied("Built.", 40),
    ],
    10_000,
  );

  if (!turns) throw new Error("resume_kept_nothing");
  expect(turns).toHaveLength(8);
  const [first, second, third] = notes(turns);
  expect(first).not.toBe(long);
  expect(first?.length).toBeLessThan(600);
  expect(second).not.toContain("tool-output:///");
  expect(third).toBe("check passed");
  expect(turns.flatMap((turn) => turn.content.map(({ type }) => type))).toEqual(
    [
      "text",
      "text",
      "tool_call",
      "tool_result",
      "tool_call",
      "tool_result",
      "tool_call",
      "tool_result",
      "text",
    ],
  );
});

test("a resumed history that is too long starts at the newest message that fits, never inside a call and its result", () => {
  const change = [
    asked("Change the font.", 100),
    ...ran("b", "check passed", 110),
    replied("Changed.", 120),
  ];
  const build = Array.from({ length: 40 }, (_, index) =>
    ran(`a${index}`, "check passed", 10 + index * 2),
  ).flat();
  const turns = resumeHistory(
    [asked("Build the app.", 0), ...build, replied("Built.", 95), ...change],
    400,
  );

  expect(turns?.map(({ timestamp }) => timestamp)).toEqual([
    100, 110, 111, 120,
  ]);
  expect(resumeHistory(change, 1)).toBeUndefined();
});

test("a history carried on twice never repeats a call id, though every response numbers its calls from 0", () => {
  // Gemini numbers calls from 0 in every response, in every run.
  const build = resumeHistory(
    [
      asked("Build the app.", 0),
      ...ran("0", "written", 10),
      ...ran("0", "check passed", 20),
      replied("Built.", 30),
    ],
    10_000,
  );
  if (!build) throw new Error("resume_kept_nothing");
  const change = resumeHistory(
    [
      ...build,
      asked("Change the font.", 40),
      ...ran("0", "check passed", 50),
      replied("Changed.", 60),
    ],
    10_000,
  );
  if (!change) throw new Error("resume_kept_nothing");
  const blocks = [
    ...change,
    asked("Change the colour.", 70),
    ...ran("0", "check passed", 80),
  ].flatMap((turn) => turn.content);
  const calls = blocks.flatMap((block) => {
    if (block.type === "tool_call") return [block.id];
    return [];
  });
  const results = blocks.flatMap((block) => {
    if (block.type === "tool_result") return [block.callId];
    return [];
  });

  expect(calls).toHaveLength(4);
  expect(new Set(calls).size).toBe(4);
  expect(results).toEqual(calls);
});

test("a carried history too long for a small window loses its oldest tasks whole, and all of them when the provider refuses the prompt", async () => {
  const build = Array.from({ length: 40 }, (_, index) =>
    ran(`a${index}`, "check passed", 10 + index * 2),
  ).flat();
  const carried = resumeHistory(
    [
      asked("Build the app.", 0),
      ...build,
      replied("Built.", 95),
      asked("Change the font.", 100),
      ...ran("0", "check passed", 110),
      replied("Changed.", 120),
    ],
    10_000,
  );
  if (!carried) throw new Error("resume_kept_nothing");
  const followUp = [
    ...carried,
    asked("Change the colour.", 200),
    ...ran("0", "check passed", 210),
  ];
  const compacted = async (inputTokens: number, trigger: string) => {
    const { output } = await trimHistory(inputTokens).apply(followUp, {
      state,
      trigger,
    });
    const blocks = output.flatMap((turn) => turn.content);
    return {
      timestamps: output.map(({ timestamp }) => timestamp),
      calls: blocks.flatMap((block) => {
        if (block.type === "tool_call") return [block.id];
        return [];
      }),
      results: blocks.flatMap((block) => {
        if (block.type === "tool_result") return [block.callId];
        return [];
      }),
    };
  };

  // The build alone is over the budget; the font change and the follow-up fit in it.
  const overBudget = await compacted(2_000, "input 1700 > 1600");
  expect(overBudget.timestamps).toEqual([100, 110, 111, 120, 200, 210, 211]);
  expect(overBudget.results).toEqual(overBudget.calls);

  // The whole history fits this budget, yet the provider refused it.
  const refused = await compacted(100_000, "context_overflow");
  expect(refused.timestamps).toEqual([200, 210, 211]);
  expect(refused.calls).toEqual(["0"]);
  expect(refused.results).toEqual(["0"]);

  const fits = await compacted(100_000, "input 1700 > 1600");
  expect(fits.timestamps).toHaveLength(followUp.length);
});

const followedUp = async (
  earlier: ConversationTurn[],
  inputTokens: number,
  trigger: string,
) => {
  const carried = resumeHistory(earlier, 10_000);
  if (!carried) throw new Error("resume_kept_nothing");
  const { output } = await trimHistory(inputTokens).apply(
    [
      ...carried,
      asked("Change the colour.", 200),
      ...ran("0", "check passed", 210),
    ],
    { state, trigger },
  );
  ConversationTurn.array().assert(carried);
  ConversationTurn.array().assert(output);
  return output.map(({ timestamp }) => timestamp);
};

test("a carried history with no tool call loses its oldest tasks whole, and all of them when the provider refuses the prompt", async () => {
  const earlier = [
    asked("Which stack is the app on?", 0),
    replied("x".repeat(4_000), 10),
    asked("Which font does it use?", 20),
    replied("Inter.", 30),
  ];

  // The first answer alone is over the budget; the second task and the follow-up fit in it.
  expect(await followedUp(earlier, 1_000, "input 900 > 800")).toEqual([
    20, 30, 200, 210, 211,
  ]);
  expect(await followedUp(earlier, 100_000, "context_overflow")).toEqual([
    200, 210, 211,
  ]);
});

test("a last carried task with no tool call is dropped like the tasks with calls before it", async () => {
  const earlier = [
    asked("Build the app.", 0),
    ...ran("0", "check passed", 10),
    replied("Built.", 20),
    asked("Which font does it use?", 30),
    replied("x".repeat(4_000), 40),
  ];

  // The last carried answer alone is over the budget; only the follow-up fits in it.
  expect(await followedUp(earlier, 1_000, "input 900 > 800")).toEqual([
    200, 210, 211,
  ]);
  expect(await followedUp(earlier, 100_000, "context_overflow")).toEqual([
    200, 210, 211,
  ]);
});
