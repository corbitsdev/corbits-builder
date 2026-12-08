import { describe, expect, test } from "bun:test";
import {
  NO_COMMENTS,
  commented,
  pinsOn,
  type CommentEvent,
  type Comments,
} from "./comments.ts";

const run = (events: readonly CommentEvent[], from = NO_COMMENTS) =>
  events.reduce<Comments>(commented, from);

const corners = { target: "corners", label: "Rounded corners" };
const accent = { target: "accent", label: "One bright accent" };
const place = (
  id: string,
  on: typeof corners,
  x = 0.5,
  y = 0.5,
): CommentEvent => ({ kind: "place", id, ...on, at: { x, y } });

describe("placing a comment", () => {
  test("a click places a blue pin with no number at that spot", () => {
    const state = run([place("a", corners, 0.2, 0.7)]);
    expect(state.writing).toEqual({
      id: "a",
      ...corners,
      at: { x: 0.2, y: 0.7 },
      words: "",
      editing: false,
    });
    expect(pinsOn(state, corners.target)).toEqual([
      { id: "a", at: { x: 0.2, y: 0.7 }, state: "new" },
    ]);
  });

  test("saving with words numbers the pins in the order placed, several on one target", () => {
    const state = run([
      place("a", corners, 0.1, 0.1),
      { kind: "type", words: "  Softer, like a paper bag  " },
      { kind: "save" },
      place("b", accent),
      { kind: "type", words: "Warmer" },
      { kind: "save" },
      place("c", corners, 0.9, 0.9),
      { kind: "type", words: "And here" },
      { kind: "save" },
    ]);
    expect(state.comments.map(({ id, text }) => [id, text])).toEqual([
      ["a", "Softer, like a paper bag"],
      ["b", "Warmer"],
      ["c", "And here"],
    ]);
    expect(pinsOn(state, corners.target)).toMatchObject([
      { id: "a", number: 1 },
      { id: "c", number: 3 },
    ]);
  });

  test("saving or cancelling without words leaves no pin", () => {
    for (const close of ["save", "cancel"] as const) {
      const state = run([
        place("a", corners),
        { kind: "type", words: "   " },
        { kind: close },
      ]);
      expect(state).toEqual(NO_COMMENTS);
      expect(pinsOn(state, corners.target)).toEqual([]);
    }
  });

  test("cancelling drops the words being written", () => {
    const state = run([
      place("a", corners),
      { kind: "type", words: "Softer" },
      { kind: "cancel" },
    ]);
    expect(state).toEqual(NO_COMMENTS);
  });

  test("placing another pin saves the comment being written, when it has words", () => {
    const state = run([
      place("a", corners),
      { kind: "type", words: "Softer" },
      place("b", accent),
    ]);
    expect(state.comments.map((item) => item.text)).toEqual(["Softer"]);
    expect(state.writing?.id).toBe("b");
  });
});

describe("a placed comment", () => {
  const placed = run([
    place("a", corners),
    { kind: "type", words: "Softer" },
    { kind: "save" },
    place("b", accent),
    { kind: "type", words: "Warmer" },
    { kind: "save" },
  ]);

  test("opens again from its pin with its words, keeping its number", () => {
    const state = commented(placed, { kind: "open", id: "a" });
    expect(state.writing).toMatchObject({ id: "a", words: "Softer" });
    expect(pinsOn(state, corners.target)).toEqual([
      { id: "a", at: { x: 0.5, y: 0.5 }, number: 1, state: "open" },
    ]);
  });

  test("reworded, keeps its place in the list", () => {
    const state = run(
      [
        { kind: "open", id: "a" },
        { kind: "type", words: "Much softer" },
        { kind: "save" },
      ],
      placed,
    );
    expect(state.comments.map((item) => item.text)).toEqual([
      "Much softer",
      "Warmer",
    ]);
  });

  test("cancelling an edit keeps the words it had", () => {
    const state = run(
      [
        { kind: "open", id: "a" },
        { kind: "type", words: "Never mind" },
        { kind: "cancel" },
      ],
      placed,
    );
    expect(state.comments).toEqual(placed.comments);
  });

  test("removed, the pins after it move up a number", () => {
    const state = commented(placed, { kind: "remove", id: "a" });
    expect(pinsOn(state, accent.target)).toEqual([
      { id: "b", at: { x: 0.5, y: 0.5 }, number: 1, state: "placed" },
    ]);
  });
});
