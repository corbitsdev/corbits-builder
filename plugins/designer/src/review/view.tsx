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

/** A comment and where its pin sits. Its number is its place in the list, from 1. */
export type Pin = { comment: Said; spot: Spot };

/** The pins made so far, the one being written, and the one selected, by number. */
export type Pins = {
  pins: readonly Pin[];
  writing: { at: Tagged; spot: Spot; words: string } | null;
  selected: number | null;
};

export type PinEvent =
  | { kind: "tag"; at: Tagged; spot: Spot }
  | { kind: "write"; words: string }
  | { kind: "add" }
  | { kind: "cancel" }
  | { kind: "remove"; pin: number }
  | { kind: "reword"; pin: number; words: string }
  | { kind: "select"; pin: number }
  | { kind: "close" };

export const NO_PINS: Pins = { pins: [], writing: null, selected: null };

/**
 * The pins for comments kept in the draft, as when the page is opened again. The exact spot clicked
 * lives only as long as the page, so a kept comment's pin sits at the middle of what it tagged.
 */
export const keptPins = (comments: readonly Said[]): Pins => ({
  pins: comments.map((comment) => {
    const [left, top, width, height] = comment.at.box;
    return {
      comment,
      spot: { spot: [0.5, 0.5], point: [left + width / 2, top + height / 2] },
    };
  }),
  writing: null,
  selected: null,
});

/** The pins with the one being written added, when it has words. */
const withWritten = ({ pins, writing }: Pins): readonly Pin[] => {
  const words = writing?.words.trim() ?? "";
  if (writing === null || words.length === 0) return pins;
  return [
    ...pins,
    { comment: { text: words, at: writing.at }, spot: writing.spot },
  ];
};

// A comment needs words: the designer acts on what the person asks, and a bare pin asks nothing.
export function pinned(state: Pins, event: PinEvent): Pins {
  switch (event.kind) {
    case "tag": {
      // Tagging elsewhere keeps the comment being written, if it has words, and drops an empty pin.
      const pins = withWritten(state);
      return {
        pins,
        writing: { at: event.at, spot: event.spot, words: "" },
        selected: pins.length + 1,
      };
    }
    case "write":
      return state.writing === null
        ? state
        : {
            pins: state.pins,
            writing: {
              at: state.writing.at,
              spot: state.writing.spot,
              words: event.words,
            },
            selected: state.selected,
          };
    case "add": {
      const pins = withWritten(state);
      if (pins === state.pins) return state;
      return { pins, writing: null, selected: pins.length };
    }
    case "cancel":
      return { pins: state.pins, writing: null, selected: null };
    case "remove":
      return {
        pins: state.pins.filter((_, index) => index !== event.pin - 1),
        writing: state.writing,
        selected: null,
      };
    case "reword": {
      const words = event.words.trim();
      if (words.length === 0) return state;
      return {
        pins: state.pins.map((pin, index) =>
          index === event.pin - 1
            ? { comment: { text: words, at: pin.comment.at }, spot: pin.spot }
            : pin,
        ),
        writing: state.writing,
        selected: state.selected,
      };
    }
    case "select":
      return { pins: state.pins, writing: state.writing, selected: event.pin };
    case "close":
      return { pins: state.pins, writing: state.writing, selected: null };
  }
}

/** Every comment that goes to the designer, the one being written included once it has words. */
export const outgoing = (state: Pins): Said[] =>
  withWritten(state).map(({ comment }) => comment);

const onPlace = (at: Tagged, shown: Place | null) =>
  shown !== null &&
  at.screen === shown.screen &&
  (at.state ?? null) === shown.state;

/** The pins the frame draws: those on the screen and state it shows, numbered as listed. */
export function framePins(state: Pins, shown: Place | null): FramePin[] {
  const drawn = state.pins.map(({ comment, spot }, index) => ({
    number: index + 1,
    at: comment.at,
    said: comment.text,
    spot,
  }));
  if (state.writing !== null)
    drawn.push({
      number: state.pins.length + 1,
      at: state.writing.at,
      said: "",
      spot: state.writing.spot,
    });
  return drawn
    .filter(({ at }) => onPlace(at, shown))
    .map(({ number, at, said, spot }) => {
      const pin: FramePin = {
        number,
        label: text.pin(number, said.length === 0 ? undefined : said),
        selected: number === state.selected,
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

type PinLayout = {
  spots: readonly Spot[];
  writing: { index: number; spot: Spot } | null;
  selected: number | null;
};

const EMPTY_LAYOUT: PinLayout = { spots: [], writing: null, selected: null };

type ReviewState = {
  synced: readonly Said[] | undefined;
  draft: readonly Said[] | undefined;
  layout: PinLayout;
};

function readPins(comments: readonly Said[] | undefined, ui: PinLayout): Pins {
  if (comments === undefined) return NO_PINS;
  const restored = keptPins(comments);
  const pins = restored.pins.map((pin, index) => ({
    comment: pin.comment,
    spot: ui.spots[index] ?? pin.spot,
  }));
  const writing = ui.writing;
  if (writing === null) return { pins, writing: null, selected: ui.selected };
  const written = pins[writing.index];
  if (written === undefined)
    return { pins, writing: null, selected: ui.selected };
  return {
    pins: pins.filter((_, index) => index !== writing.index),
    writing: {
      at: written.comment.at,
      spot: writing.spot,
      words: written.comment.text,
    },
    selected: ui.selected,
  };
}

function applyPinEvents(
  comments: readonly Said[] | undefined,
  layout: PinLayout,
  events: readonly PinEvent[],
): { comments: Said[]; layout: PinLayout } {
  let next = readPins(comments, layout);
  for (const event of events) {
    next = pinned(next, event);
  }
  let writing: PinLayout["writing"] = null;
  if (next.writing !== null) {
    writing = { index: next.pins.length, spot: next.writing.spot };
  }
  const nextLayout: PinLayout = {
    spots: next.pins.map((pin) => pin.spot),
    writing,
    selected: next.selected,
  };
  const nextComments = next.pins.map((pin) => pin.comment);
  if (next.writing !== null)
    nextComments.push({ at: next.writing.at, text: next.writing.words });
  return { comments: nextComments, layout: nextLayout };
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

  const select = (pin: number) => {
    setEditing(null);
    setReading(false);
    if (state.selected === pin && state.writing === null)
      return dispatch({ kind: "close" });
    dispatch({ kind: "select", pin });
  };
  const writingPin = state.pins.length + 1;
  const chosen =
    state.selected === null ? undefined : state.pins[state.selected - 1];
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
  if (state.writing !== null)
    overlay = (
      <div key={`writing:${String(writingPin)}`} className={styles.panel}>
        {label(writingPin, state.writing.spot.name)}
        <Card
          state="writing"
          comment={state.writing.words}
          onSave={(words) =>
            dispatch({ kind: "write", words }, { kind: "add" })
          }
          onCancel={() => dispatch({ kind: "cancel" })}
        />
      </div>
    );
  else if (chosen !== undefined && state.selected !== null) {
    const pin = state.selected;
    overlay = (
      <div key={`pin:${String(pin)}`} className={styles.panel}>
        {label(pin, undefined)}
        <Card
          state={editing === pin ? "writing" : "saved"}
          comment={chosen.comment.text}
          paired
          onSave={(words) => {
            dispatch({ kind: "reword", pin, words });
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
          onEdit={() => setEditing(pin)}
          onDelete={() => dispatch({ kind: "remove", pin })}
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
          dispatch({ kind: "tag", at, spot });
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
                    active:
                      reading &&
                      state.writing === null &&
                      state.selected === null,
                    disabled: state.writing !== null || editing !== null,
                    onSelect: () => {
                      if (state.writing !== null || editing !== null) return;
                      if (!reading && state.selected !== null) {
                        setEditing(null);
                        dispatch({ kind: "close" });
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
