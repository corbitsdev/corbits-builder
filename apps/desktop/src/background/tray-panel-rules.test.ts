import { expect, test } from "bun:test";
import type { TrayPanelRequest } from "../commands.ts";
import { panelPosition, panelRequest } from "./tray-panel-rules.ts";

const workArea = { x: 0, y: 25, width: 1440, height: 875 };
const size = { width: 360, height: 320 };
const choice = {
  questionId: "q1",
  promptId: "kind",
  options: [{ label: "Web app", description: "" }],
};
const item = (x: number) => ({ x, y: 0, width: 30, height: 25 });

test("the panel sits centred under the tray item, inside the edges of its screen", () => {
  expect(panelPosition(item(700), size, workArea)).toEqual({ x: 535, y: 25 });
  expect(panelPosition(item(1400), size, workArea).x).toBe(1072);
  expect(panelPosition(item(10), size, workArea).x).toBe(8);
  // A display to the left of the main one starts below zero.
  const second = { ...workArea, x: -1440 };
  expect(panelPosition(item(-1430), size, second).x).toBe(-1432);
});

test("only the page's known requests are read, and a height is kept in range", () => {
  expect(panelRequest({ do: "open", projectId: "p1" })).toEqual({
    do: "open",
    projectId: "p1",
  });
  expect(panelRequest({ do: "quit", extra: 1 })).toEqual({ do: "quit" });
  expect(panelRequest({ do: "resize", height: 9000 })).toEqual({
    do: "resize",
    height: 520,
  });
  expect(panelRequest({ do: "resize", height: 1 })).toEqual({
    do: "resize",
    height: 120,
  });
  const answer: TrayPanelRequest = {
    do: "answer",
    projectId: "p1",
    choice,
    label: "Web app",
  };
  expect(panelRequest(structuredClone(answer))).toEqual(answer);
  for (const junk of [
    undefined,
    null,
    "quit",
    {},
    { do: "erase" },
    { do: "open" },
    { do: "open", projectId: 1 },
    { ...answer, projectId: "" },
    { ...answer, label: "Desktop app" },
    { ...answer, choice: undefined },
    { ...answer, choice: { ...choice, questionId: 1 } },
    { do: "resize", height: "200" },
    { do: "resize", height: Number.NaN },
  ])
    expect(panelRequest(junk)).toBeUndefined();
});
