import { beforeEach, expect, test } from "bun:test";
import { createDeltaBus, type LivePartial } from "./delta-bus.ts";

type Deltas = Parameters<
  ReturnType<typeof createDeltaBus>["publish"]
>[0]["deltas"];

// Each call's frames numbered in the order they are made, as a worker numbers them.
let ordinals = new Map<string, number>();
beforeEach(() => {
  ordinals = new Map();
});
const frame = (deltas: Deltas, attempt = 0, intentId = "i1") => {
  const ordinal = ordinals.get(intentId) ?? 0;
  ordinals.set(intentId, ordinal + 1);
  return { runId: "r1", intentId, attempt, ordinal, deltas };
};
const numbered = (ordinal: number, text: string) => ({
  runId: "r1",
  intentId: "i1",
  attempt: 0,
  ordinal,
  deltas: [{ type: "text" as const, text }],
});

test("a subscriber gets the cumulative partial on each frame", () => {
  const bus = createDeltaBus();
  const seen: LivePartial[] = [];
  bus.subscribe("r1", (partial) => seen.push(partial));
  bus.publish(frame([{ type: "text", text: "Hel" }]));
  bus.publish(
    frame([
      { type: "text", text: "lo" },
      { type: "thinking", thinking: "Hm" },
    ]),
  );
  expect(seen.map((partial) => [partial.text, partial.thinking])).toEqual([
    ["Hel", undefined],
    ["Hello", "Hm"],
  ]);
  expect("thinking" in seen[0]!).toBe(false);
});

test("a thinking delta with no text, as encrypted reasoning arrives, still marks the call thinking", () => {
  const bus = createDeltaBus();
  bus.publish(frame([{ type: "thinking", thinking: "" }]));
  expect(bus.current("r1")[0]?.thinking).toBe("");
});

test("a call is complete once something else follows its whole arguments", () => {
  const bus = createDeltaBus();
  bus.publish(
    frame([{ type: "tool_call", id: "a", name: "plan", argumentsJson: "" }]),
  );
  bus.publish(
    frame([
      { type: "tool_call", id: "a", name: "plan", argumentsJson: '{"x":' },
    ]),
  );
  bus.publish(
    frame([{ type: "tool_call", id: "a", name: "plan", argumentsJson: "1}" }]),
  );
  expect(bus.current("r1")[0]?.toolCalls).toEqual([
    { id: "a", name: "plan", partialArguments: '{"x":1}', complete: false },
  ]);
  bus.publish(
    frame([
      { type: "tool_call", id: "b", name: "discover", argumentsJson: "" },
    ]),
  );
  expect(bus.current("r1")[0]?.toolCalls.map((call) => call.complete)).toEqual([
    true,
    false,
  ]);
});

test("a new attempt restarts the partial and an older one is dropped", () => {
  const bus = createDeltaBus();
  bus.publish(frame([{ type: "text", text: "first" }]));
  bus.publish(frame([{ type: "text", text: "second" }], 1));
  bus.publish(frame([{ type: "text", text: "late" }], 0));
  expect(
    bus.current("r1").map((partial) => [partial.attempt, partial.text]),
  ).toEqual([[1, "second"]]);
});

test("a subscriber joining mid-call is shown what was said so far", () => {
  const bus = createDeltaBus();
  bus.publish(frame([{ type: "text", text: "so far" }]));
  const seen: string[] = [];
  bus.subscribe("r1", (partial) => seen.push(partial.text))();
  expect(seen).toEqual(["so far"]);
});

test("a settled call is forgotten and its late frames dropped", () => {
  const bus = createDeltaBus();
  bus.publish(frame([{ type: "text", text: "done" }]));
  bus.settle("r1", "i1");
  bus.publish(frame([{ type: "text", text: "late" }]));
  expect(bus.current("r1")).toEqual([]);
});

test("a call no one settles is dropped once idle", () => {
  let now = 0;
  const bus = createDeltaBus({ now: () => now, idleMs: 100 });
  bus.publish(frame([{ type: "text", text: "orphan" }]));
  now = 500;
  bus.publish(frame([{ type: "text", text: "fresh" }], 0, "i2"));
  expect(bus.current("r1").map((partial) => partial.intentId)).toEqual(["i2"]);
});

test("a listener that throws does not reach the publisher", () => {
  const bus = createDeltaBus();
  bus.subscribe("r1", () => {
    throw new Error("broken stream");
  });
  expect(() => bus.publish(frame([{ type: "text", text: "x" }]))).not.toThrow();
});

test("a frame that overtakes the one before it waits for it", () => {
  const bus = createDeltaBus();
  bus.publish(numbered(1, " world"));
  expect(bus.current("r1")[0]?.text).toBe("");
  bus.publish(numbered(0, "hello"));
  bus.publish(numbered(2, "!"));
  expect(bus.current("r1")[0]?.text).toBe("hello world!");
});

test("frames past a lost one are never applied", () => {
  const bus = createDeltaBus();
  bus.publish(numbered(0, "hello"));
  bus.publish(numbered(2, " world"));
  bus.publish(numbered(3, "!"));
  expect(bus.current("r1")[0]?.text).toBe("hello");
});

test("a call decided again replaces what the earlier one said", () => {
  const bus = createDeltaBus();
  bus.publish(numbered(0, "before"));
  bus.publish(numbered(1, " the crash"));
  bus.publish(numbered(0, "after"));
  expect(bus.current("r1")[0]?.text).toBe("after");
});
