/**
 * Comments placed on spots of a screen: each on one target, such as a card, numbered in the order
 * they were placed, and the one being written. Pure functions, so the tests need no screen.
 */

/** Where on its target a comment was placed, as fractions of the target's width and height. */
export type CommentPoint = { x: number; y: number };

export type Comment = {
  id: string;
  /** What the comment is on, such as a card's key. */
  target: string;
  /** The target's name as the person read it, such as a card's title. */
  label: string;
  at: CommentPoint;
  text: string;
};

/** The comment being written, new at a spot or opened again from its pin. */
type Writing = Omit<Comment, "text"> & {
  words: string;
  /** A placed comment, opened from its pin. */
  editing: boolean;
};

export type Comments = {
  comments: readonly Comment[];
  writing: Writing | null;
};

export type CommentEvent =
  | ({ kind: "place" } & Omit<Comment, "text">)
  | { kind: "open"; id: string }
  | { kind: "type"; words: string }
  | { kind: "save" }
  | { kind: "cancel" }
  | { kind: "remove"; id: string };

export const NO_COMMENTS: Comments = { comments: [], writing: null };

/** The comments with the one being written kept, when it has words. */
function kept({ comments, writing }: Comments): readonly Comment[] {
  if (writing === null) return comments;
  const text = writing.words.trim();
  if (text.length === 0) return comments;
  const { id, target, label, at } = writing;
  const comment = { id, target, label, at, text };
  return writing.editing
    ? comments.map((item) => (item.id === id ? comment : item))
    : [...comments, comment];
}

// Blank words are never saved: an empty pin gives the reader nothing to act on.
export function commented(state: Comments, event: CommentEvent): Comments {
  switch (event.kind) {
    case "place": {
      const { id, target, label, at } = event;
      // Placing another pin saves the words written so far, if there are any.
      return {
        comments: kept(state),
        writing: { id, target, label, at, words: "", editing: false },
      };
    }
    case "open": {
      if (state.writing?.id === event.id) return state;
      const comments = kept(state);
      const existing = comments.find((item) => item.id === event.id);
      if (existing === undefined) return state;
      const { text, ...placed } = existing;
      return { comments, writing: { ...placed, words: text, editing: true } };
    }
    case "type":
      return state.writing === null
        ? state
        : { ...state, writing: { ...state.writing, words: event.words } };
    case "save":
      return { comments: kept(state), writing: null };
    case "cancel":
      return { comments: state.comments, writing: null };
    case "remove":
      return {
        comments: state.comments.filter((item) => item.id !== event.id),
        writing: state.writing?.id === event.id ? null : state.writing,
      };
  }
}

/** A pin on a target: blue with no number while new, numbered once placed, open while written in. */
export type Pin = { id: string; at: CommentPoint } & (
  | { state: "new" }
  | { state: "placed" | "open"; number: number }
);

export function pinsOn(state: Comments, target: string): Pin[] {
  const pins = state.comments.flatMap((item, index): Pin[] =>
    item.target === target
      ? [
          {
            id: item.id,
            at: item.at,
            number: index + 1,
            state: state.writing?.id === item.id ? "open" : "placed",
          },
        ]
      : [],
  );
  const { writing } = state;
  if (writing !== null && !writing.editing && writing.target === target)
    pins.push({ id: writing.id, at: writing.at, state: "new" });
  return pins;
}
