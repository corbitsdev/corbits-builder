import { describe, expect, test } from "bun:test";
import {
  COMMENT_MAX_LENGTH,
  Comments as CommentsSchema,
  NO_COMMENTS,
  commentKey,
  commented,
  pinsOn,
  withWriting,
  writingOn,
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
): CommentEvent => ({ kind: "place", pin: { id, ...on, at: { x, y } } });

describe("placing a comment", () => {
  test("a click places a blue pin with no number at that spot", () => {
    const state = run([place("a", corners, 0.2, 0.7)]);
    expect(state.writing).toEqual({
      kind: "new",
      pin: { id: "a", ...corners, at: { x: 0.2, y: 0.7 } },
      words: "",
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
    expect(writingOn(state, accent.target)?.id).toBe("b");
  });

  test("words not yet saved are in the value the parent keeps, and count once kept", () => {
    const state = run([place("a", corners), { kind: "type", words: "Softer" }]);
    expect(state.comments).toEqual([]);
    expect(state.writing?.words).toBe("Softer");
    expect(withWriting(state).map((item) => item.text)).toEqual(["Softer"]);
  });

  test("the value round-trips through its schema, as a project value does", () => {
    const state = run([
      place("a", corners),
      { kind: "type", words: "Softer" },
      { kind: "save" },
      place("b", accent, 0, 1),
      { kind: "type", words: "Warm" },
    ]);
    const kept: Comments = CommentsSchema.assert(
      JSON.parse(JSON.stringify(state)),
    );
    expect(kept).toEqual(state);
  });

  test("words past the cap are cut at it, so a saved comment always fits its schema", () => {
    const state = run([
      place("a", corners),
      { kind: "type", words: "a".repeat(COMMENT_MAX_LENGTH + 200) },
      { kind: "save" },
    ]);
    expect(state.comments[0]?.text).toHaveLength(COMMENT_MAX_LENGTH);
    expect(CommentsSchema.allows(state)).toBe(true);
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
    expect(state.writing).toEqual({ kind: "open", id: "a", words: "Softer" });
    expect(writingOn(state, corners.target)).toMatchObject({ placed: true });
    expect(pinsOn(state, corners.target)).toEqual([
      { id: "a", at: { x: 0.5, y: 0.5 }, number: 1, state: "open" },
    ]);
  });

  test("pressing its pin again closes it, keeping the words typed", () => {
    const state = run(
      [
        { kind: "open", id: "a" },
        { kind: "type", words: "Much softer" },
        { kind: "open", id: "a" },
      ],
      placed,
    );
    expect(state.writing).toBeNull();
    expect(state.comments.map((item) => item.text)).toEqual([
      "Much softer",
      "Warmer",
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

  test("saved with only spaces, keeps the words it had", () => {
    const state = run(
      [
        { kind: "open", id: "a" },
        { kind: "type", words: "  " },
        { kind: "save" },
      ],
      placed,
    );
    expect(state.comments).toEqual(placed.comments);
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

  test("removed while open, its box closes", () => {
    const state = run(
      [
        { kind: "open", id: "a" },
        { kind: "remove", id: "a" },
      ],
      placed,
    );
    expect(state.writing).toBeNull();
    expect(state.comments.map((item) => item.id)).toEqual(["b"]);
  });

  test("removing another keeps the comment being written", () => {
    const state = run(
      [
        place("c", corners),
        { kind: "type", words: "Here" },
        { kind: "remove", id: "a" },
      ],
      placed,
    );
    expect(state.writing).toMatchObject({ kind: "new", words: "Here" });
  });
});

describe("keys in the comment field", () => {
  const enter = ({ isComposing = false, keyCode = 0 }) =>
    commentKey({ key: "Enter", shiftKey: false, isComposing, keyCode });

  test("Enter that ends a composition is left to the input method", () => {
    expect(enter({ isComposing: true })).toBeNull();
    // Safari reports the composing Enter with isComposing already false.
    expect(enter({ keyCode: 229 })).toBeNull();
  });
});
