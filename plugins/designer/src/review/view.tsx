import type {
  ReviewedDesign,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { useRef, useState, type CSSProperties, type RefObject } from "react";
import {
  Attachment,
  AttachmentPreview,
  Attachments,
  Button,
} from "@corbits/react-ui";
import { Download, Monitor, Smartphone } from "lucide-react";
import { ScreenshotPins } from "@corbits-builder/plugin-ui/comment-layer";
import {
  commented,
  NO_COMMENTS,
  withWriting,
  type Comment,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import {
  useComposerBridge,
  type ComposerBridgeConfig,
} from "@corbits-builder/plugin-ui/composer-bridge";
import {
  PageAside,
  PageBack,
  PageBounded,
  PageTop,
  usePageScroll,
} from "@corbits-builder/plugin-ui/page";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { ScreenSettledLine } from "@corbits-builder/plugin-ui/screen-card";
import { StepHeading } from "../step-heading.tsx";
import { text } from "./definition.ts";
import grid from "./grid.module.css";
import type { Input, Output } from "./schema.ts";
import styles from "./view.module.css";

export type Host = {
  design: ReviewedDesign | null;
};

type Answer = typeof Output.infer;

type Props = ScreenViewProps<
  typeof Input.infer,
  Answer,
  typeof Input.infer,
  Host
>;

const DEVICES = [
  { id: "desktop", icon: <Monitor size={16} aria-hidden="true" /> },
  { id: "phone", icon: <Smartphone size={16} aria-hidden="true" /> },
] as const;

const TOOL = { size: "icon", className: styles.toolButton } as const;
const EMPTY_FAILED: ReadonlySet<string> = new Set();

const routeOf = (shot: string) => shot.slice(".shots/".length, -".png".length);

const hashOf = (shot: string) => `#/${routeOf(shot)}`;

const spoken = (name: string) => {
  const words = name.replaceAll(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const screenKeyOf = (shot: string) => routeOf(shot).replace(/\/.*$/, "");

const stateOf = (shot: string) => {
  const route = routeOf(shot);
  const slash = route.indexOf("/");
  return slash === -1 ? text.defaultState : spoken(route.slice(slash + 1));
};

const nameOf = (shot: string) => {
  const screen = spoken(screenKeyOf(shot));
  const state = stateOf(shot);
  return state === text.defaultState ? screen : text.enlarged(screen, state);
};

export function feedbackMessage(
  pins: readonly Comment[],
  words: string,
): string {
  const lines = pins.map(({ target, at, text: note }) =>
    text.commentLine(target, at.x, at.y, note.trim()),
  );
  const typed = words.trim();
  return typed === "" ? lines.join("\n") : `${lines.join("\n")}\n\n${typed}`;
}

export function reviewComposerConfig({
  comments,
  submitting,
  onShow,
  onClear,
  onSend,
}: {
  comments: Comments;
  submitting: boolean;
  onShow: () => void;
  onClear: () => void;
  onSend: (words: string) => boolean | Promise<boolean>;
}): ComposerBridgeConfig {
  if (withWriting(comments).length === 0) return {};
  return {
    placeholder: text.commentsPlaceholder,
    sendLabel: text.sendChanges,
    comments: {
      count: comments.comments.length,
      disabled: submitting,
      onShow,
      onRemove: onClear,
    },
    send: onSend,
  };
}

/** The words the person typed under their pins, which the message carries after the pins' lines. */
export function typedWords(answer: Answer): string {
  const message = answer.message ?? "";
  const pins = answer.comments?.comments ?? [];
  if (pins.length === 0) return message;
  const lines = feedbackMessage(pins, "");
  return message.startsWith(lines)
    ? message.slice(lines.length).trim()
    : message;
}

/**
 * What the person asked to change: each pin on a thumbnail of its screen, the dot where they put
 * it, then their words. A pin is shown where it was put only on the version they reviewed, so a
 * later design keeps the pin's words and screen name without a picture that no longer matches.
 */
function ReviewSettled({
  answer,
  design,
}: {
  answer: Answer;
  design: ReviewedDesign | null;
}) {
  // Only changes sent with pins reach here; `chose` has the host draw the rest as one line.
  const pins = answer.comments?.comments ?? [];
  const base =
    design !== null && design.version === answer.version
      ? design.files.url
      : undefined;
  const words = typedWords(answer);
  return (
    <>
      <ul className={styles.pinned}>
        {pins.map((pin) => (
          <li key={pin.id}>
            {base === undefined ? null : (
              <Attachments variant="tiles">
                <Attachment
                  className={styles.pinTile}
                  // The picture is cropped toward the pin by the fractions that place the dot, so
                  // the dot marks the spot whatever the screenshot's shape.
                  style={
                    {
                      "--pin-x": `${String(pin.at.x * 100)}%`,
                      "--pin-y": `${String(pin.at.y * 100)}%`,
                    } as CSSProperties
                  }
                  data={{
                    name: nameOf(pin.target),
                    mediaType: "image/png",
                    url: base + pin.target,
                  }}
                >
                  <AttachmentPreview />
                  <span className={styles.pinDot} aria-hidden="true" />
                </Attachment>
              </Attachments>
            )}
            <div>
              <p className={styles.pinScreen}>{nameOf(pin.target)}</p>
              <p>{pin.text}</p>
            </div>
          </li>
        ))}
      </ul>
      {words === "" ? null : <ScreenSettledLine>{words}</ScreenSettledLine>}
    </>
  );
}

/**
 * The design exactly as it was filed, filling the page, for the person to try. Approving it and
 * saying what to change both happen in the prompt box.
 */
function MockupReview(props: Props) {
  const {
    answer,
    draft,
    submitting,
    prepared: { resources: host },
  } = props;
  if (answer !== undefined)
    return <ReviewSettled answer={answer} design={host?.design ?? null} />;
  if (host === undefined || host.design === null)
    return <p className={styles.note}>{text.noDesign}</p>;
  return (
    <Review
      key={host.design.files.url}
      design={host.design}
      comments={draft.comments ?? NO_COMMENTS}
      onComment={(comments) =>
        props.setDraft({
          comments: {
            comments: [...comments.comments],
            writing: comments.writing,
          },
        })
      }
      onSubmit={(output) => props.submit(output)}
      submitting={submitting}
    />
  );
}

export function ShotStage({
  fileUrl,
  picture,
  comments,
  submitting,
  onComment,
  onError,
}: {
  fileUrl: string;
  picture: string;
  comments: Comments;
  submitting: boolean;
  onComment: (comments: Comments) => void;
  onError: () => void;
}) {
  return (
    <div className={grid.shotScroll}>
      <div className={grid.shotStage} data-slot="review-shot-stage">
        <ScreenshotPins
          target={picture}
          label={routeOf(picture)}
          words={text}
          value={comments}
          onChange={onComment}
          disabled={submitting}
        >
          <img
            src={fileUrl + picture}
            alt={routeOf(picture)}
            onError={onError}
          />
        </ScreenshotPins>
      </div>
    </div>
  );
}

/**
 * Names the opened picture in the page's top row. A live page can be clicked through to other
 * screens without telling us, so it keeps the general title. Without `onBack` there is no gallery
 * to return to.
 */
export function EnlargedHeader({
  shot,
  live,
  onBack,
}: {
  shot: string;
  live: boolean;
  onBack: (() => void) | undefined;
}) {
  return (
    <PageTop
      start={
        onBack === undefined ? null : (
          <PageBack label={text.back} onClick={onBack} />
        )
      }
      middle={
        <h2 className={styles.enlargedName}>
          {live ? text.title : nameOf(shot)}
        </h2>
      }
    />
  );
}

/** Every screen's pictures under its name. The parent keeps the scroll position for Back. */
function Gallery({
  fileUrl,
  shots,
  failed,
  scrollRef,
  onOpen,
  onFail,
}: {
  fileUrl: string;
  shots: readonly string[];
  failed: ReadonlySet<string>;
  scrollRef: RefObject<number>;
  onOpen: (shot: string) => void;
  onFail: (shot: string) => void;
}) {
  usePageScroll(scrollRef);
  return (
    <div className={grid.gallery} data-slot="review-grid">
      <StepHeading title={text.title} intro={text.intro} />
      {[...Map.groupBy(shots, screenKeyOf)].map(([key, states]) => (
        <section key={key} className={grid.screen}>
          <h3 className={grid.screenName}>
            {spoken(key)}
            <span className={grid.count}>{text.states(states.length)}</span>
          </h3>
          <ul className={grid.tiles}>
            {states.map((shot) => (
              <li key={shot}>
                <button
                  type="button"
                  className={grid.tile}
                  onClick={() => onOpen(shot)}
                >
                  {failed.has(shot) ? (
                    <span className={grid.tileFallback} aria-hidden="true">
                      <Monitor size={20} />
                    </span>
                  ) : (
                    <img
                      src={fileUrl + shot}
                      alt=""
                      loading="lazy"
                      onError={() => onFail(shot)}
                    />
                  )}
                  <span className={grid.tileName}>{stateOf(shot)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Each screen as a picture that opens larger, then live; without pictures, the live page alone. */
function Review({
  design,
  comments,
  onComment,
  onSubmit,
  submitting,
}: {
  design: ReviewedDesign;
  comments: Comments;
  onComment: (comments: Comments) => void;
  onSubmit: (output: Answer) => Promise<boolean>;
  submitting: boolean;
}) {
  const { files, version } = design;
  const [hash, setHash] = useState("");
  const [device, setDevice] = useState<"desktop" | "phone" | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<string>>(EMPTY_FAILED);
  const scrollRef = useRef(0);
  const pins = withWriting(comments);
  const sendPins = async (words: string) => {
    const sent = await onSubmit({
      decision: "changes",
      version,
      message: feedbackMessage(pins, words),
      // Kept beside the message so the settled card can draw each pin on its screen.
      ...(pins.length === 0
        ? {}
        : { comments: { comments: [...pins], writing: null } }),
    });
    if (sent) onComment(NO_COMMENTS);
    return sent;
  };
  const markFailed = (shot: string) =>
    setFailed((current) =>
      current.has(shot) ? current : new Set(current).add(shot),
    );
  const listed = files.shots?.length ? files.shots : undefined;
  const shots = listed?.some((shot) => !failed.has(shot)) ? listed : undefined;
  const onlyShot = listed?.length === 1 ? listed[0] : undefined;
  const effectiveHash = onlyShot === undefined ? hash : hashOf(onlyShot);
  const opened = listed?.find((shot) => hashOf(shot) === effectiveHash);
  const picture =
    opened === undefined || failed.has(opened) ? undefined : opened;
  const live = device ?? (picture === undefined ? "desktop" : null);
  const open = (next: string) => {
    setHash(next);
    setDevice(null);
  };
  // Showing the comments opens the first one's picture and its box, which scrolls into view. A second
  // open on the same pin would close it, so a box already open there stays as it is.
  const showComments = () => {
    const first = comments.comments[0];
    if (submitting || first === undefined) return;
    open(hashOf(first.target));
    const { writing } = comments;
    if (writing?.kind === "open" && writing.id === first.id) return;
    onComment(commented(comments, { kind: "open", id: first.id }));
  };
  useComposerBridge(
    reviewComposerConfig({
      comments,
      submitting,
      onShow: showComments,
      onClear: () => onComment(NO_COMMENTS),
      onSend: sendPins,
    }),
  );
  const inGrid = shots !== undefined && effectiveHash === "";
  // The gallery is a page that scrolls; an opened screen, a picture or the live page, stands
  // between the top row and the prompt box, and scrolls itself.
  const page = inGrid ? (
    <Gallery
      fileUrl={files.url}
      shots={shots}
      failed={failed}
      scrollRef={scrollRef}
      onOpen={(shot) => open(hashOf(shot))}
      onFail={markFailed}
    />
  ) : (
    <PageBounded>
      {picture !== undefined && live === null ? (
        <ShotStage
          fileUrl={files.url}
          picture={picture}
          comments={comments}
          submitting={submitting}
          onComment={onComment}
          onError={() => markFailed(picture)}
        />
      ) : (
        <div
          className={`${styles.stage} ${live === "phone" ? grid.phone : ""}`}
        >
          <PageFrame
            files={{ ...files, url: files.url + effectiveHash }}
            title={text.title}
          />
        </div>
      )}
    </PageBounded>
  );
  return (
    <section data-slot="mockup-review" aria-label={text.title}>
      {opened === undefined ? null : (
        <EnlargedHeader
          shot={opened}
          live={live !== null}
          onBack={
            shots !== undefined && shots.length > 1 ? () => open("") : undefined
          }
        />
      )}
      {page}
      <PageAside>
        <div
          className={styles.toolbar}
          data-slot="review-toolbar"
          role="toolbar"
          aria-label={text.actions}
        >
          {!inGrid &&
            DEVICES.map(({ id, icon }) => (
              <Button
                key={id}
                {...TOOL}
                variant={live === id ? "secondary" : "ghost"}
                aria-label={text[id]}
                title={text[id]}
                aria-pressed={live === id}
                onClick={() => setDevice(live === id ? null : id)}
              >
                {icon}
              </Button>
            ))}
          <Button
            asChild
            variant="ghost"
            size="icon"
            className={styles.toolButton}
          >
            <a
              href={files.download}
              download
              aria-label={text.download}
              title={text.download}
            >
              <Download size={16} aria-hidden="true" />
            </a>
          </Button>
        </div>
      </PageAside>
    </section>
  );
}

export default MockupReview;
