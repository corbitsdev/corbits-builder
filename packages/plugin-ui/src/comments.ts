import { type } from "arktype";

/**
 * Every pin on every screen goes through this one reducer. The reducer reads only the id of each
 * pin, so a screen can pass its own pin shape.
 */

/** Fractions of the target's width and height. */
export const CommentPoint = type({
  x: "0 <= number <= 1",
  y: "0 <= number <= 1",
});
export type CommentPoint = typeof CommentPoint.infer;

const CommentSpot = type({
  id: "string > 0",
  target: "string > 0",
  label: "string",
  at: CommentPoint,
});
type CommentSpot = typeof CommentSpot.infer;

/** Fields cap their input at this length too, so typed words never fail the schema. */
export const COMMENT_MAX_LENGTH = 1000;

export const Comment = CommentSpot.and({
  text: type.string.atLeastLength(1).atMostLength(COMMENT_MAX_LENGTH),
});
export type Comment = typeof Comment.infer;

export const Writing = type({
  kind: "'new'",
  pin: CommentSpot,
  words: "string",
}).or({
  kind: "'open'",
  id: "string > 0",
  words: "string",
});

export const Comments = type({
  comments: Comment.array(),
  writing: Writing.or("null"),
});

type Pinned = { id: string };

export type Writing<Pin extends Pinned = CommentSpot> =
  | { kind: "new"; pin: Pin; words: string }
  | { kind: "open"; id: string; words: string };

export type Comments<Pin extends Pinned = CommentSpot> = {
  comments: readonly (Pin & { text: string })[];
  writing: Writing<Pin> | null;
};

export type CommentEvent<Pin extends Pinned = CommentSpot> =
  | { kind: "place"; pin: Pin }
  | { kind: "open"; id: string }
  | { kind: "type"; words: string }
  | { kind: "save" }
  | { kind: "cancel" }
  | { kind: "remove"; id: string }
  | { kind: "clear" };

export type Pin = { id: string; at: CommentPoint } & (
  | { state: "new" }
  | { state: "placed" | "open"; number: number }
);

export const NO_COMMENTS: Comments = { comments: [], writing: null };

function writingId(writing: Writing<Pinned>): string {
  if (writing.kind === "new") return writing.pin.id;
  return writing.id;
}

export function withWriting<Pin extends Pinned>({
  comments,
  writing,
}: Comments<Pin>): readonly (Pin & { text: string })[] {
  if (writing === null) return comments;
  const text = writing.words.trim();
  if (text.length === 0) return comments;
  if (writing.kind === "new") return [...comments, { ...writing.pin, text }];
  return comments.map((item) => {
    if (item.id !== writing.id) return item;
    return { ...item, text };
  });
}

// A blank comment is never saved, because an empty pin gives the reader nothing to act on.
export function commented<Pin extends Pinned>(
  state: Comments<Pin>,
  event: CommentEvent<Pin>,
): Comments<Pin> {
  switch (event.kind) {
    case "place":
      return {
        comments: withWriting(state),
        writing: { kind: "new", pin: event.pin, words: "" },
      };
    case "open": {
      // A pin already open closes, as a second press on a disclosure does.
      if (state.writing !== null && writingId(state.writing) === event.id)
        return { comments: withWriting(state), writing: null };
      const comments = withWriting(state);
      const existing = comments.find((item) => item.id === event.id);
      if (existing === undefined) return state;
      return {
        comments,
        writing: { kind: "open", id: event.id, words: existing.text },
      };
    }
    case "type": {
      if (state.writing === null) return state;
      // Pasted words past the cap would fail the draft schema, and the whole draft would be lost.
      const words = event.words.slice(0, COMMENT_MAX_LENGTH);
      return { ...state, writing: { ...state.writing, words } };
    }
    case "save":
      return { comments: withWriting(state), writing: null };
    case "cancel":
      return { comments: state.comments, writing: null };
    case "remove":
      return {
        comments: state.comments.filter((item) => item.id !== event.id),
        writing:
          state.writing !== null && writingId(state.writing) === event.id
            ? null
            : state.writing,
      };
    case "clear":
      // Clears what is saved. A new pin's words were never saved, so they stay where they are.
      return {
        comments: [],
        writing: state.writing?.kind === "new" ? state.writing : null,
      };
  }
}

export function pinsOn(state: Comments, target: string): Pin[] {
  const { writing } = state;
  let open: string | null = null;
  if (writing?.kind === "open") open = writing.id;
  const pins = state.comments.flatMap((item, index): Pin[] => {
    if (item.target !== target) return [];
    const number = index + 1;
    if (item.id === open)
      return [{ id: item.id, at: item.at, number, state: "open" }];
    return [{ id: item.id, at: item.at, number, state: "placed" }];
  });
  if (writing?.kind === "new" && writing.pin.target === target)
    pins.push({ id: writing.pin.id, at: writing.pin.at, state: "new" });
  return pins;
}

export function writingOn(
  state: Comments,
  target: string,
): { id: string; at: CommentPoint; words: string; placed: boolean } | null {
  const { writing } = state;
  if (writing === null) return null;
  if (writing.kind === "new") {
    const { id, at } = writing.pin;
    if (writing.pin.target !== target) return null;
    return { id, at, words: writing.words, placed: false };
  }
  const opened = state.comments.find((item) => item.id === writing.id);
  if (opened?.target !== target) return null;
  return { id: opened.id, at: opened.at, words: writing.words, placed: true };
}

export function commentKey(event: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode: number;
}): "save" | "cancel" | null {
  // Safari ends a composition with an Enter whose isComposing is already false.
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.key === "Escape") return "cancel";
  if (event.key === "Enter" && !event.shiftKey) return "save";
  return null;
}
