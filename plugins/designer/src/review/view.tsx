import type {
  ReviewedDesign,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ArrowLeft, Info, MapPin } from "lucide-react";
import {
  COMMENT_MAX_LENGTH,
  commented,
  withWriting,
  type CommentEvent,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import {
  ScreenSettledLine,
  SettledAnswers,
} from "@corbits-builder/plugin-ui/screen-card";
import { usePromptPlaceholder } from "@corbits-builder/plugin-ui/screen-actions";
import { text } from "./definition.ts";
import { Output, type At, type Comment, type Input } from "./schema.ts";
import styles from "./view.module.css";

type Device = "desktop" | "phone";
type Place = { screen: string; state: string | null };
type ScreenStates = { screen: string; states: readonly string[] };
type Tagged = typeof At.infer;
type Said = typeof Comment.infer;

/** Where in the tagged element the click fell, and the element's own short name, if it has one. */
export type Spot = {
  spot: [number, number];
  point?: [number, number];
  name?: string;
};

/** A numbered pin the frame draws over a tagged place, and the name it reads out. */
export type FramePin = {
  number: number;
  label: string;
  selected: boolean;
  testid?: string;
  id?: string;
  screen?: string;
  path?: readonly number[];
  spot: Spot["spot"];
};

/** The host's frame around a design bundle, and the messages it passes back from it. */
export type FrameProps = {
  files: Readonly<Record<string, string>>;
  device: Device;
  tagging: boolean;
  onScreens(screens: readonly ScreenStates[]): void;
  onShown(shown: Place | null): void;
  onTag(at: Tagged, spot: Spot): void;
  start?: string;
  pins?: readonly FramePin[];
  onPin?(pin: number, point?: [number, number]): void;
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
  /** Keeps the words within the comment schema's limit. */
  maxLength?: number;
  onSave?: (comment: string) => void;
  onCancel?: () => void;
  onType?: (words: string) => void;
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

/** The draft stores no ids, so a pin read back from it takes its index as its id. */
type ReviewPin = { id: string; at: Tagged; spot: Spot };
export type Pins = Comments<ReviewPin>;
type PinEvent = CommentEvent<ReviewPin>;

const NEAR_MARGIN = "50%";
const NO_PINS: Pins = { comments: [], writing: null };
const PAGE_SLOT = '[data-slot="review-page"]';
const PANEL_BOTTOM_GUTTER = "calc(var(--box-height, 0px) + var(--space-3))";
const PANEL_FLIP_Y = 0.65;
const PANEL_RIGHT_GUTTER = "calc(var(--space-3) + 3.5rem)";
const PANEL_WIDTH = "min(20rem, calc(100% - 5rem))";

const clampFraction = (value: number) => Math.min(1, Math.max(0, value));
const percent = (fraction: number) =>
  `${String(clampFraction(fraction) * 100)}%`;

/** Positions the active comment panel near its pin while keeping it inside the frame. */
export function panelPosition(
  point: readonly [number, number] | null | undefined,
): CSSProperties | undefined {
  if (point === null || point === undefined) return undefined;
  const x = percent(point[0]);
  const y = percent(point[1]);
  const left = `clamp(var(--space-3), calc(${x} + 2rem), max(var(--space-3), calc(100% - ${PANEL_WIDTH} - ${PANEL_RIGHT_GUTTER})))`;
  if (clampFraction(point[1]) > PANEL_FLIP_Y) {
    const bottom = `clamp(${PANEL_BOTTOM_GUTTER}, calc(100% - ${y} + 2.25rem), max(${PANEL_BOTTOM_GUTTER}, calc(100% - var(--space-3) - 10rem)))`;
    return {
      left,
      right: "auto",
      top: "auto",
      bottom,
      maxHeight: `calc(100% - ${bottom} - var(--space-3))`,
    };
  }
  const top = `clamp(var(--space-3), calc(${y} + var(--space-2)), max(var(--space-3), calc(100% - ${PANEL_BOTTOM_GUTTER} - 10rem)))`;
  return {
    left,
    right: "auto",
    top,
    bottom: "auto",
    maxHeight: `calc(100% - ${top} - ${PANEL_BOTTOM_GUTTER})`,
  };
}

/** Holds what the draft does not keep, in the draft's order. */
type PinLayout = {
  pins: readonly { id: string; spot: Spot }[];
  writing:
    | { kind: "new"; index: number }
    | { kind: "open"; index: number; saved: string }
    | null;
};

export const EMPTY_LAYOUT: PinLayout = { pins: [], writing: null };

/** Opens the comment again after the save, so its card shows the saved text. */
export const saved = (id: string, words: string): PinEvent[] => [
  { kind: "type", words },
  { kind: "save" },
  { kind: "open", id },
];

/**
 * The pins for comments kept in the draft, as when the page is opened again. A comment kept before
 * its spot was stored has its pin at the middle of what it tagged.
 */
export const keptPins = (comments: readonly Said[]): Pins => ({
  comments: comments.map((comment, index) => {
    let spot: Spot["spot"] = [0.5, 0.5];
    if (comment.at.spot !== undefined) spot = comment.at.spot;
    return {
      id: String(index),
      at: comment.at,
      text: comment.text,
      spot: { spot },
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
      };
      if (at.testid !== undefined) pin.testid = at.testid;
      else if (at.id !== undefined) pin.id = at.id;
      if (at.screen !== undefined) pin.screen = at.screen;
      if (at.path !== undefined) pin.path = at.path;
      return pin;
    });
}

/** The changes asked for, then the person's own words, so the record shows nothing was lost. */
function ChangesSettled({ answer }: { answer: ReviewOutput }) {
  const answers = [
    { asked: text.asked, answer: text.changes(answer.comments.length) },
  ];
  if (answer.message !== undefined)
    answers.push({ asked: text.added, answer: answer.message });
  return <SettledAnswers answers={answers} />;
}

export function MockupReview(props: Props) {
  const {
    answer,
    prepared: { resources: host },
  } = props;
  if (answer?.decision === "approved")
    return <ScreenSettledLine>{text.approved}</ScreenSettledLine>;
  if (answer !== undefined) return <ChangesSettled answer={answer} />;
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

export function readPins(
  comments: readonly Said[] | undefined,
  ui: PinLayout,
): Pins {
  if (comments === undefined) return NO_PINS;
  const kept = keptPins(comments).comments;
  // A draft changed from outside the page no longer lines up with the layout, so its pins are read
  // back as kept ones, each with its index for an id. A new pin still without words was never kept.
  if (ui.pins.length !== kept.length)
    return {
      comments: kept.filter((pin) => pin.text.length > 0),
      writing: null,
    };
  const placed = kept.map((pin, index) => ({ ...pin, ...ui.pins[index] }));
  const { writing } = ui;
  if (writing === null) return { comments: placed, writing: null };
  const written = placed[writing.index];
  if (written === undefined) return { comments: placed, writing: null };
  if (writing.kind === "open") {
    const reopened = [...placed];
    reopened[writing.index] = { ...written, text: writing.saved };
    return {
      comments: reopened,
      writing: { kind: "open", id: written.id, words: written.text },
    };
  }
  return {
    comments: placed.filter((_, index) => index !== writing.index),
    writing: {
      kind: "new",
      pin: { id: written.id, at: written.at, spot: written.spot },
      words: written.text,
    },
  };
}

export function applyPinEvents(
  comments: readonly Said[] | undefined,
  layout: PinLayout,
  events: readonly PinEvent[],
): { comments: Said[]; layout: PinLayout } {
  let next = readPins(comments, layout);
  for (const event of events) {
    next = commented(next, event);
  }
  let nextComments = next.comments.map(({ at, text }) => ({ at, text }));
  const pins = next.comments.map(({ id, spot }) => ({ id, spot }));
  const { writing } = next;
  let written: PinLayout["writing"] = null;
  if (writing?.kind === "new") {
    written = { kind: "new", index: nextComments.length };
    nextComments.push({ at: writing.pin.at, text: writing.words.trim() });
    pins.push({ id: writing.pin.id, spot: writing.pin.spot });
  } else if (writing?.kind === "open") {
    const index = next.comments.findIndex((pin) => pin.id === writing.id);
    const opened = next.comments[index];
    if (opened !== undefined) {
      written = { kind: "open", index, saved: opened.text };
      nextComments = withWriting(next).map(({ at, text }) => ({ at, text }));
    }
  }
  return { comments: nextComments, layout: { pins, writing: written } };
}

/** What the prompt box asks for now; undefined leaves it to the definition's reply or the host. */
function boxHint(now: {
  tool: boolean;
  tagging: boolean;
  writing: boolean;
  commented: boolean;
}): string | undefined {
  if (now.commented) {
    if (now.tool) return text.addToComments;
    return text.addOrApprove;
  }
  if (now.writing) return text.writeInCard;
  if (!now.tool) return undefined;
  if (now.tagging) return text.tagHint;
  return text.tagFirst;
}

const ignore = () => undefined;

const spoken = (name: string) => {
  const words = name.replaceAll(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const placesOf = ({ screen, states }: ScreenStates): Place[] => {
  if (states.length === 0) return [{ screen, state: null }];
  return states.map((state) => ({ screen, state }));
};

const nameOf = ({ screen, state }: Place) => {
  if (state === null) return spoken(screen);
  return text.enlarged(spoken(screen), spoken(state));
};

const routeOf = ({ screen, state }: Place) => {
  if (state === null) return `#/${screen}`;
  return `#/${screen}/${state}`;
};

function StateTile({
  frame: Frame,
  files,
  screen,
  state,
  comments,
  onScreens,
  onOpen,
}: Place & {
  frame: ComponentType<FrameProps>;
  files: FrameProps["files"];
  comments: Pins;
  onScreens: FrameProps["onScreens"];
  onOpen(): void;
}) {
  // A mockup that ignores the route shows another state than asked; the tile names what it shows.
  const [seen, setSeen] = useState<Place | null>(null);
  let named: Place = { screen, state };
  if (seen !== null) named = seen;
  let label = spoken(named.screen);
  if (named.state !== null) label = spoken(named.state);
  const tileRef = useRef<HTMLLIElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const tile = tileRef.current;
    if (tile === null || near) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { root: tile.closest(PAGE_SLOT), rootMargin: NEAR_MARGIN },
    );
    watch.observe(tile);
    return () => watch.disconnect();
  }, [near]);
  let frame: ReactNode = null;
  if (near)
    frame = (
      <div className={styles.shotPage}>
        <Frame
          files={files}
          start={routeOf({ screen, state })}
          device="desktop"
          tagging={false}
          pins={framePins(comments, named)}
          onScreens={onScreens}
          onShown={setSeen}
          onTag={ignore}
        />
      </div>
    );
  return (
    <li ref={tileRef} className={styles.tile} data-slot="review-state">
      <div className={styles.shot} inert>
        {frame}
      </div>
      <button type="button" className={styles.open} onClick={onOpen}>
        {label}
      </button>
    </li>
  );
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
  const [anchor, setAnchor] = useState<[number, number] | null>(null);
  // What the designer said of this version, and the last round's comments, open from the bar.
  const [reading, setReading] = useState(false);
  const [screens, setScreens] = useState<readonly ScreenStates[] | null>(null);
  const [enlarged, setEnlarged] = useState<Place | null>(null);
  const pageRef = useRef<HTMLElement>(null);
  const pageTop = useRef(0);
  useLayoutEffect(() => {
    const shownPage = pageRef.current;
    if (enlarged === null && shownPage !== null)
      shownPage.scrollTop = pageTop.current;
  }, [enlarged]);
  const [layout, setLayout] = useState<PinLayout>(EMPTY_LAYOUT);
  const state = readPins(draft.comments, layout);
  const dispatch = (...events: PinEvent[]) => {
    let nextLayout: PinLayout | undefined;
    setDraft((current) => {
      const next = applyPinEvents(current.comments, layout, events);
      nextLayout = next.layout;
      return { comments: next.comments };
    });
    if (nextLayout !== undefined) {
      setLayout(nextLayout);
      return;
    }
    setLayout(applyPinEvents(draft.comments, layout, events).layout);
  };
  const pins = framePins(state, shown);
  const lastRound =
    host.earlierAnswer === undefined
      ? []
      : Output.assert(host.earlierAnswer).comments;

  const { writing } = state;
  let opened: string | null = null;
  if (writing?.kind === "open") opened = writing.id;
  const select = (pin: number, point?: [number, number]) => {
    setEditing(null);
    setReading(false);
    // Opening another pin keeps a new pin's typed words as its comment, as a save does.
    const target = state.comments[pin - 1];
    if (target === undefined) return;
    setAnchor(point ?? target.spot.point ?? null);
    dispatch({ kind: "open", id: target.id });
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
      // The card's field starts from its comment once, so each new pin gets its own card.
      <div
        key={`writing:${id}`}
        className={styles.panel}
        style={panelPosition(anchor ?? writing.pin.spot.point)}
      >
        {label(writingPin, writing.pin.spot.name)}
        <Card
          state="writing"
          // Stays empty as the words are typed: the card puts itself away on a press elsewhere when
          // its field still holds what it opened with, so following the typed words would drop them.
          comment=""
          maxLength={COMMENT_MAX_LENGTH}
          onSave={(words) => dispatch(...saved(id, words))}
          onCancel={() => dispatch({ kind: "cancel" })}
          onType={(words) => dispatch({ kind: "type", words })}
        />
      </div>
    );
  } else if (opened !== null && chosen !== undefined) {
    const pin = index + 1;
    overlay = (
      <div
        key={`pin:${opened}`}
        className={styles.panel}
        style={panelPosition(anchor ?? chosen.spot.point)}
      >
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
          onCancel={() => {
            dispatch({ kind: "type", words: chosen.text });
            setEditing(null);
          }}
          onType={(words) => dispatch({ kind: "type", words })}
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

  const listed = screens !== null && screens.length > 0;
  const onPage = listed && enlarged === null;
  usePromptPlaceholder(
    boxHint({
      tool: !onPage,
      tagging,
      writing: writing?.kind === "new" || editing !== null,
      commented:
        draft.comments?.some((said) => said.text.trim().length > 0) === true,
    }),
  );
  const back = () => {
    if (opened !== null) dispatch({ kind: "cancel" });
    setEditing(null);
    setAnchor(null);
    setReading(false);
    setTagging(false);
    setShown(null);
    setEnlarged(null);
  };
  const open = (place: Place) => {
    const shownPage = pageRef.current;
    if (shownPage !== null) pageTop.current = shownPage.scrollTop;
    setEnlarged(place);
  };
  let page: ReactNode = null;
  if (screens !== null && listed)
    page = (
      <section
        ref={pageRef}
        className={styles.page}
        data-slot="review-page"
        aria-label={text.title}
        hidden={!onPage}
      >
        <h2 className={styles.title}>{text.title}</h2>
        <p className={styles.intro}>{text.intro}</p>
        {screens.map((entry) => {
          const places = placesOf(entry);
          return (
            <section key={entry.screen} className={styles.screen}>
              <h3 className={styles.screenName}>
                {spoken(entry.screen)}
                <span className={styles.count}>
                  {text.states(places.length)}
                </span>
              </h3>
              <ul className={styles.tiles}>
                {places.map((place) => (
                  <StateTile
                    key={routeOf(place)}
                    frame={Frame}
                    files={design.files}
                    screen={place.screen}
                    state={place.state}
                    comments={state}
                    onScreens={setScreens}
                    onOpen={() => open(place)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </section>
    );

  let header: ReactNode = null;
  let start = "";
  if (enlarged !== null) {
    start = routeOf(enlarged);
    // The Screen menu and the mockup's own links move the frame off the state that was opened.
    let named = enlarged;
    if (shown !== null) named = shown;
    header = (
      <header className={styles.enlarged}>
        <button
          type="button"
          className={styles.back}
          aria-label={text.back}
          // The card holds unsaved words, so leaving it open would lose them.
          disabled={writing?.kind === "new" || editing !== null}
          onClick={back}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <h2 className={styles.enlargedName}>{nameOf(named)}</h2>
      </header>
    );
  }
  let single: ReactNode = null;
  if (!onPage)
    single = (
      <section
        className={styles.review}
        data-slot="mockup-review"
        aria-label={text.title}
      >
        {header}
        <Frame
          files={design.files}
          start={start}
          device={device}
          tagging={tagging}
          pins={pins}
          onPin={select}
          onScreens={setScreens}
          onShown={setShown}
          onTag={(at, spot) => {
            setEditing(null);
            setReading(false);
            setAnchor(spot.point ?? null);
            dispatch({
              kind: "place",
              pin: {
                id: crypto.randomUUID(),
                at: { ...at, spot: spot.spot },
                spot,
              },
            });
          }}
          bar={{
            onDevice: (next) => {
              setAnchor(null);
              setDevice(next);
            },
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

  return (
    <div className={styles.root}>
      {page}
      {single}
    </div>
  );
}

export default MockupReview;
