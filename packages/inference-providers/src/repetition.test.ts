import { expect, test } from "bun:test";
import type { Turn } from "@corbits-experimental/core-protocol";
import { judgeReply, repetitionWatch } from "./repetition.ts";

const reply = (content: Turn["content"]): Turn => ({
  role: "assistant",
  content,
  at: "2026-12-14T00:00:00.000Z",
});

function varied(length: number): string {
  let text = "";
  for (let i = 0; text.length < length; i++)
    text += `Step ${String(i)}: ${Math.sin(i).toFixed(8)} `;
  return text;
}

test("the watch cuts a block whose newest characters repeat one long passage", () => {
  const watch = repetitionWatch();
  const passage = "Bramble: I'll append the shell classes.\n";
  let tripped = false;
  for (let i = 0; i < 1000 && !tripped; i++) tripped = watch(passage);
  expect(tripped).toBe(true);
});

test("the watch lets identical drafted cards shorter than its span through", () => {
  const watch = repetitionWatch();
  const card = `${"x".repeat(860)} recipe\n`;
  const lead = varied(9000);
  let tripped = watch(lead);
  for (let i = 0; i < 6; i++) tripped ||= watch(card);
  expect(tripped).toBe(false);
});

test("a reply is judged by its text, or by its reasoning when it has none", () => {
  expect(judgeReply(reply([{ type: "text", text: "Done." }]), 0.2)).toBe("ok");
  expect(
    judgeReply(reply([{ type: "text", text: "na ".repeat(4000) }]), 0.2),
  ).toBe("degenerate-turn");
  expect(judgeReply(reply([{ type: "thinking", thinking: "hmm" }]), 0.2)).toBe(
    "cut-off-turn",
  );
  expect(
    judgeReply(
      reply([{ type: "thinking", thinking: "again ".repeat(3000) }]),
      0.2,
    ),
  ).toBe("degenerate-turn");
  expect(judgeReply(reply([]), 0.2)).toBe("cut-off-turn");
  expect(
    judgeReply(
      reply([{ type: "tool_call", id: "c", name: "read_file", arguments: {} }]),
      0.2,
    ),
  ).toBe("ok");
  expect(judgeReply(reply([{ type: "text", text: varied(20_000) }]), 0.2)).toBe(
    "ok",
  );
});
