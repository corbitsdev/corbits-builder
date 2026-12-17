import { describe, expect, test } from "bun:test";
import { fakeProjectRead } from "@corbits-builder/plugin/testing";
import { PUBLISH_ASKED } from "../go-ahead.ts";
import ask from "./definition.ts";

const project = fakeProjectRead({
  now: Date.parse("2026-11-26T12:00:00.000Z"),
});

describe("ask", () => {
  test("records the press, dated by the server, and wakes the coordinator to do it", () => {
    const pressed = ask.run(project, { for: "takeDown" });
    expect(pressed.saves).toEqual([
      {
        name: PUBLISH_ASKED,
        value: { for: "takeDown", at: "2026-11-26T12:00:00.000Z" },
      },
    ]);
    const publishing = ask.run(project, { for: "publish" }).note;
    expect(pressed.note).toBeString();
    expect(pressed.note).not.toBe("");
    expect(publishing).toBeString();
    expect(publishing).not.toBe("");
    expect(publishing).not.toBe(pressed.note);
  });
});
