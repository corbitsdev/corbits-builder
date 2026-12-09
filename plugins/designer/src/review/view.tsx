import type {
  ReviewedDesign,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
/**
 * The mockup review: the design's mockup filling the page in the host's sandboxed frame, as the
 * design pane shows it, with a numbered pin on each place the person tagged. The pane's floating
 * bar moves between screens and devices and tags a place; a pin's comment opens in the host's
 * comment card over the page. The host answers it from the screen's decision: approve, or send
 * the comments back. Settles to one line in the conversation once answered.
 */
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { Info, MapPin } from "lucide-react";
import {
  COMMENT_MAX_LENGTH,
  commented,
  type CommentEvent,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import {
  ScreenSettled,
  ScreenSettledLine,
} from "@corbits-builder/plugin-ui/screen-card";
import { text } from "./definition.ts";
import { Output, type At, type Comment, type Input } from "./schema.ts";
import styles from "./view.module.css";

type Device = "desktop" | "phone";
type Place = { screen: string; state: string | null };
type Tagged = typeof At.infer;
type Said = typeof Comment.infer;

/** Where in the tagged element the click fell, and the element's own short name, if it has one. */
export type Spot = {
  spot: [number, number];
  point: [number, number];
  name?: string;
};

/** A numbered pin the frame draws over a tagged place, and the name it reads out. */
export type FramePin = {
  number: number;
  label: string;
  selected: boolean;
  testid?: string;
  id?: string;
  spot: Spot["spot"];
  point: Spot["point"];
};

/** The host's frame around a design bundle, and the messages it passes back from it. */
export type FrameProps = {
  files: Readonly<Record<string, string>>;
  device: Device;
  tagging: boolean;
  onScreens(
    screens: readonly { screen: string; states: readonly string[] }[],
  ): void;
  onShown(shown: Place | null): void;
  onTag(at: Tagged, spot: Spot): void;
  pins?: readonly FramePin[];
  onPin?(pin: number): void;
  /** The design pane's floating bar around a frame that fills the page, and a panel over it. */
  bar?:
    | {
        onDevice(device: Device): void;
        actions: readonly BarAction[];
        overlay?: ReactNode;
      }
    | undefined;
};

/** One of the screen's own actions on the host's bar, after the mockup's screens and devices. */
export type BarAction = {
  id: string;
  label: string;
  icon?: ReactNode;
  active?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
};

/** The host's card a comment is written and kept in, as on a written page. */
export type CardProps = {
  state: "writing" | "saved";
  comment: string;
  paired?: boolean;
  /** The most the field takes, so its words fit the comment's schema once saved. */
  maxLength?: number;
  onSave?: (comment: string) => void;
  onCancel?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
};

export type Host = {
  design: ReviewedDesign | null;
  mockupFrame: ComponentType<FrameProps>;
  commentCard: ComponentType<CardProps>;
  earlierAnswer: unknown;
};

type ReviewOutput = typeof Output.infer;
type Props = ScreenViewProps<
  typeof Input.infer,
  ReviewOutput,
  typeof Input.infer,
  Host
>;

/**
 * A pin in the mockup: the element it tagged and the spot clicked on it. The draft stores no ids,
 * so a comment read back from it takes its index; a pin tagged on this page has the id it was
 * placed with. Its number is its index plus 1.
 */
export type ReviewPin = { id: string; at: Tagged; spot: Spot };
export type Pins = Comments<ReviewPin>;
type PinEvent = CommentEvent<ReviewPin>;

const NO_PINS: Pins = { comments: [], writing: null };

/**
 * What the page knows of each comment in the draft and the draft does not keep: its pin's id and
 * the exact spot clicked, in the draft's order.
 */
export type PinLayout = {
  pins: readonly { id: string; spot: Spot }[];
  /** The comment in the draft being written: a new one, or a kept one opened from its pin. */
  writing: { kind: "new" | "open"; index: number } | null;
};

export const EMPTY_LAYOUT: PinLayout = { pins: [], writing: null };

type ReviewState = {
  synced: readonly Said[] | undefined;
  draft: readonly Said[] | undefined;
  layout: PinLayout;
};

/** Saves a comment's words, then opens it again so its card shows the saved text. */
export const saved = (id: string, words: string): PinEvent[] => [
  { kind: "type", words },
  { kind: "save" },
  { kind: "open", id },
];

/**
 * The pins for comments kept in the draft, as when the page is opened again. The exact spot clicked
 * lives only as long as the page, so a kept comment's pin sits at the middle of what it tagged.
 */
export const keptPins = (comments: readonly Said[]): Pins => ({
  comments: comments.map((comment, index) => {
    const [left, top, width, height] = comment.at.box;
    return {
      id: String(index),
      at: comment.at,
      text: comment.text,
      spot: { spot: [0.5, 0.5], point: [left + width / 2, top + height / 2] },
    };
  }),
  writing: null,
});

const onPlace = (at: Tagged, shown: Place | null) =>
  shown !== null &&
  at.screen === shown.screen &&
  (at.state ?? null) === shown.state;

/** The pins the frame draws: those on the screen and state it shows, numbered as listed. */
export function framePins(state: Pins, shown: Place | null): FramePin[] {
  const { writing } = state;
  const drawn = state.comments.map(({ id, at, text: said, spot }, index) => ({
    number: index + 1,
    at,
    said,
    spot,
    selected: writing?.kind === "open" && writing.id === id,
  }));
  if (writing?.kind === "new")
    drawn.push({
      number: state.comments.length + 1,
      at: writing.pin.at,
      said: "",
      spot: writing.pin.spot,
      selected: true,
    });
  return drawn
    .filter(({ at }) => onPlace(at, shown))
    .map(({ number, at, said, spot, selected }) => {
      const pin: FramePin = {
        number,
        label: text.pin(number, said.length === 0 ? undefined : said),
        selected,
        spot: spot.spot,
        point: spot.point,
      };
      if (at.testid !== undefined) pin.testid = at.testid;
      else if (at.id !== undefined) pin.id = at.id;
      return pin;
    });
}

export function MockupReview(props: Props) {
  const {
    answer,
    prepared: { resources: host },
  } = props;
  if (answer?.decision === "approved")
    return <ScreenSettledLine>{text.approved}</ScreenSettledLine>;
  if (answer !== undefined)
    return (
      <ScreenSettled
        asked={text.asked}
        answer={text.changes(answer.comments.length)}
      />
    );
  if (host === undefined || host.design === null)
    return <p className={styles.note}>{text.noDesign}</p>;
  return (
    <Review
      prepared={props.prepared}
      draft={props.draft}
      setDraft={props.setDraft}
      design={host.design}
    />
  );
}

/** The pins for the comments in the draft, with the ids and spots the page gave them. */
export function readPins(
  comments: readonly Said[] | undefined,
  ui: PinLayout,
): Pins {
  if (comments === undefined) return NO_PINS;
  const kept = keptPins(comments).comments;
  // A draft changed from outside the page no longer lines up with the layout, so its pins are read
  // back as kept ones, each with its index for an id.
  if (ui.pins.length !== kept.length) return { comments: kept, writing: null };
  const placed = kept.map((pin, index) => ({ ...pin, ...ui.pins[index] }));
  const { writing } = ui;
  if (writing === null) return { comments: placed, writing: null };
  const written = placed[writing.index];
  if (written === undefined) return { comments: placed, writing: null };
  if (writing.kind === "open")
    return {
      comments: placed,
      writing: { kind: "open", id: written.id, words: written.text },
    };
  return {
    comments: placed.filter((_, index) => index !== writing.index),
    writing: {
      kind: "new",
      pin: { id: written.id, at: written.at, spot: written.spot },
      words: written.text,
    },
  };
}

/** Runs pin events over the draft, returning the draft to store and the layout for the page. */
export function applyPinEvents(
  comments: readonly Said[] | undefined,
  layout: PinLayout,
  events: readonly PinEvent[],
): { comments: Said[]; layout: PinLayout } {
  let next = readPins(comments, layout);
  for (const event of events) {
    next = commented(next, event);
  }
  const nextComments = next.comments.map(({ at, text }) => ({ at, text }));
  const pins = next.comments.map(({ id, spot }) => ({ id, spot }));
  const { writing } = next;
  let written: PinLayout["writing"] = null;
  if (writing?.kind === "new") {
    written = { kind: "new", index: nextComments.length };
    nextComments.push({ at: writing.pin.at, text: writing.words });
    pins.push({ id: writing.pin.id, spot: writing.pin.spot });
  } else if (writing?.kind === "open") {
    const index = next.comments.findIndex((pin) => pin.id === writing.id);
    if (index !== -1) written = { kind: "open", index };
  }
  return { comments: nextComments, layout: { pins, writing: written } };
}

function Review({
  prepared: { input, resources: host },
  draft,
  setDraft,
  design,
}: Pick<Props, "prepared" | "draft" | "setDraft"> & {
  design: ReviewedDesign;
}) {
  const Frame = host.mockupFrame;
  const Card = host.commentCard;
  const [device, setDevice] = useState<Device>("desktop");
  const [tagging, setTagging] = useState(false);
  const [shown, setShown] = useState<Place | null>(null);
  // The kept comment being reworded in its card, by its pin's number.
  const [editing, setEditing] = useState<number | null>(null);
  // What the designer said of this version, and the last round's comments, open from the bar.
  const [reading, setReading] = useState(false);
  const [review, setReview] = useState<ReviewState>(() => ({
    synced: draft.comments,
    draft: draft.comments,
    layout: EMPTY_LAYOUT,
  }));
  if (review.synced !== draft.comments) {
    setReview((current) => ({
      ...current,
      synced: draft.comments,
      draft: draft.comments,
    }));
  }
  const latestRef = useRef({ draft: review.draft, layout: review.layout });
  useEffect(() => {
    latestRef.current = { draft: review.draft, layout: review.layout };
  }, [review.draft, review.layout]);
  const state = readPins(review.draft, review.layout);
  const dispatch = (...events: PinEvent[]) => {
    const prev = latestRef.current;
    const next = applyPinEvents(prev.draft, prev.layout, events);
    latestRef.current = { draft: next.comments, layout: next.layout };
    setReview((current) => {
      const applied = applyPinEvents(current.draft, current.layout, events);
      return {
        synced: current.synced,
        draft: applied.comments,
        layout: applied.layout,
      };
    });
    setDraft((current) => ({
      comments: applyPinEvents(current.comments, prev.layout, events).comments,
    }));
  };
  const pins = framePins(state, shown);
  const lastRound =
    host.earlierAnswer === undefined
      ? []
      : Output.assert(host.earlierAnswer).comments;

  const { writing } = state;
  let opened: string | null = null;
  if (writing?.kind === "open") opened = writing.id;
  const select = (pin: number) => {
    setEditing(null);
    setReading(false);
    // The host's card holds a new comment's words until it is saved, so opening another pin now
    // would lose them.
    if (writing?.kind === "new") return;
    const id = state.comments[pin - 1]?.id;
    if (id === undefined) return;
    dispatch({ kind: "open", id });
  };
  const writingPin = state.comments.length + 1;
  const index = state.comments.findIndex((pin) => pin.id === opened);
  const chosen = state.comments[index];
  const about = input.note !== undefined || lastRound.length > 0;

  const label = (pin: number, name: string | undefined) => (
    <p className={styles.label}>
      <span className={styles.badge} aria-hidden="true">
        {pin}
      </span>
      {text.commentOn(pin)}
      {name === undefined ? null : <span className={styles.name}>{name}</span>}
    </p>
  );
  let overlay: ReactNode = null;
  if (writing?.kind === "new") {
    const { id } = writing.pin;
    overlay = (
      // The card holds the words typed until they are saved, so a new pin gets a new card.
      <div key={`writing:${id}`} className={styles.panel}>
        {label(writingPin, writing.pin.spot.name)}
        <Card
          state="writing"
          comment={writing.words}
          maxLength={COMMENT_MAX_LENGTH}
          onSave={(words) => dispatch(...saved(id, words))}
          onCancel={() => dispatch({ kind: "cancel" })}
        />
      </div>
    );
  } else if (opened !== null && chosen !== undefined) {
    const pin = index + 1;
    overlay = (
      <div key={`pin:${opened}`} className={styles.panel}>
        {label(pin, undefined)}
        <Card
          state={editing === pin ? "writing" : "saved"}
          comment={chosen.text}
          maxLength={COMMENT_MAX_LENGTH}
          paired
          onSave={(words) => {
            dispatch(...saved(opened, words));
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
          onEdit={() => setEditing(pin)}
          onDelete={() => dispatch({ kind: "remove", id: opened })}
        />
      </div>
    );
  } else if (reading && about)
    overlay = (
      <div className={styles.panel}>
        {input.note === undefined ? null : (
          <p className={styles.note}>{input.note}</p>
        )}
        {lastRound.length === 0 ? null : (
          <>
            <h2 className={styles.heading}>{text.lastRound}</h2>
            <ul className={styles.list} data-slot="last-round">
              {lastRound.map((comment, index) => (
                <li
                  key={`${String(index)}:${comment.text}`}
                  className={styles.past}
                >
                  {comment.text}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  else if (tagging)
    overlay = (
      <p className={styles.hint} aria-live="polite">
        {text.tagHint}
      </p>
    );

  return (
    <section
      className={styles.review}
      data-slot="mockup-review"
      aria-label={text.title}
    >
      <Frame
        files={design.files}
        device={device}
        tagging={tagging}
        pins={pins}
        onPin={select}
        onScreens={() => undefined}
        onShown={setShown}
        onTag={(at, spot) => {
          setEditing(null);
          setReading(false);
          dispatch({
            kind: "place",
            pin: { id: crypto.randomUUID(), at, spot },
          });
        }}
        bar={{
          onDevice: setDevice,
          actions: [
            {
              id: "tag",
              label: text.tag,
              icon: <MapPin size={16} aria-hidden="true" />,
              active: tagging,
              onSelect: () => setTagging((on) => !on),
            },
            ...(about
              ? [
                  {
                    id: "about",
                    label: text.about,
                    icon: <Info size={16} aria-hidden="true" />,
                    active: reading && writing === null,
                    disabled: writing?.kind === "new" || editing !== null,
                    onSelect: () => {
                      if (writing?.kind === "new" || editing !== null) return;
                      if (!reading && opened !== null) {
                        setEditing(null);
                        dispatch({ kind: "cancel" });
                      }
                      setReading((open) => !open);
                    },
                  },
                ]
              : []),
          ],
          overlay,
        }}
      />
    </section>
  );
}

export default MockupReview;
