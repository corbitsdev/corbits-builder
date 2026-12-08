import { expect, test } from "bun:test";
import { applyPinEvents, EMPTY_LAYOUT, readPins, saved } from "./view.tsx";

const box: [number, number, number, number] = [0, 0, 80, 20];
const at = (testid: string) => ({ page: "index.html", testid, tag: "a", box });
const spot = { spot: [0.5, 0.5], point: [40, 10] } satisfies {
  spot: [number, number];
  point: [number, number];
};
const tag = (id: string, testid: string) =>
  ({ kind: "place", pin: { id, at: at(testid), spot } }) as const;

test("a second tag gets its own pin, never the id of an empty one tagged before it", () => {
  const first = applyPinEvents([], EMPTY_LAYOUT, [tag("a", "search")]);
  const second = applyPinEvents(first.comments, first.layout, [
    tag("b", "header"),
  ]);
  expect(readPins(second.comments, second.layout).writing).toMatchObject({
    kind: "new",
    pin: { id: "b", at: at("header") },
  });
  expect(second.comments).toEqual([{ at: at("header"), text: "" }]);
});

test("a tag keeps its id once saved, so its card opens on the same pin", () => {
  const tagged = applyPinEvents([], EMPTY_LAYOUT, [tag("a", "search")]);
  const kept = applyPinEvents(
    tagged.comments,
    tagged.layout,
    saved("a", "Bigger"),
  );
  expect(readPins(kept.comments, kept.layout).writing).toEqual({
    kind: "open",
    id: "a",
    words: "Bigger",
  });
  expect(kept.comments).toEqual([{ at: at("search"), text: "Bigger" }]);
});
