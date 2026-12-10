import { expect, test } from "bun:test";
import {
  applyPinEvents,
  EMPTY_LAYOUT,
  framePins,
  readPins,
  saved,
} from "./view.tsx";

const box: [number, number, number, number] = [0, 0, 80, 20];
const at = (testid: string) => ({ page: "index.html", testid, tag: "a", box });
const spot = { spot: [0.5, 0.5] } satisfies { spot: [number, number] };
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

test("a kept comment's pin on a data-testid other rows share is found again from its screen, after a reload", () => {
  const clicked = { spot: [0.8, 0.25] } satisfies { spot: [number, number] };
  const tagged = {
    page: "index.html",
    screen: "orders",
    testid: "order-row",
    path: [1, 2],
    tag: "li",
    box,
    spot: clicked.spot,
  };
  const kept = applyPinEvents([], EMPTY_LAYOUT, [
    { kind: "place", pin: { id: "a", at: tagged, spot: clicked } },
    ...saved("a", "Bigger"),
  ]);
  const reloaded = readPins(kept.comments, EMPTY_LAYOUT);
  expect(framePins(reloaded, { screen: "orders", state: null })).toMatchObject([
    { number: 1, screen: "orders", path: [1, 2], spot: clicked.spot },
  ]);
});

test("words typed and not saved are in the draft, so a second tag, a reload or Send keeps them", () => {
  const typed = applyPinEvents([], EMPTY_LAYOUT, [
    tag("a", "search"),
    { kind: "type", words: "Bigger" },
  ]);
  expect(typed.comments).toEqual([{ at: at("search"), text: "Bigger" }]);
  const second = applyPinEvents(typed.comments, typed.layout, [
    tag("b", "header"),
  ]);
  expect(readPins(second.comments, EMPTY_LAYOUT).comments).toMatchObject([
    { text: "Bigger" },
  ]);
  const editing = applyPinEvents(typed.comments, EMPTY_LAYOUT, [
    { kind: "open", id: "0" },
    { kind: "type", words: "Smaller" },
  ]);
  expect(editing.comments).toEqual([{ at: at("search"), text: "Smaller" }]);
  const cancelled = applyPinEvents(editing.comments, editing.layout, [
    { kind: "type", words: "Bigger" },
    { kind: "cancel" },
  ]);
  expect(cancelled.comments).toEqual([{ at: at("search"), text: "Bigger" }]);
});
