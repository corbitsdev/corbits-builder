import type {
  ReviewedDesign,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { useRef, useState } from "react";
import { Button } from "@corbits/react-ui";
import { ArrowLeft, Download, Monitor, Smartphone } from "lucide-react";
import { ScreenshotPins } from "@corbits-builder/plugin-ui/comment-layer";
import {
  NO_COMMENTS,
  withWriting,
  type Comment,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import {
  useComposerBridge,
  type ComposerBridgeConfig,
} from "@corbits-builder/plugin-ui/composer-bridge";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { ScreenSettledLine } from "@corbits-builder/plugin-ui/screen-card";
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
  pins,
  submitting,
  onClear,
  onSend,
}: {
  pins: readonly Comment[];
  submitting: boolean;
  onClear: () => void;
  onSend: (words: string) => boolean | Promise<boolean>;
}): ComposerBridgeConfig {
  if (pins.length === 0) return {};
  return {
    placeholder: text.commentsPlaceholder,
    sendLabel: text.sendChanges,
    tokens: [
      {
        label: text.comments(pins.length),
        disabled: submitting,
        onRemove: onClear,
      },
    ],
    send: onSend,
  };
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
    return (
      <ScreenSettledLine>
        {answer.decision === "approved"
          ? text.approved
          : (answer.message ?? text.sendChanges)}
      </ScreenSettledLine>
    );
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
      <ScreenshotPins
        target={picture}
        label={routeOf(picture)}
        words={text}
        value={comments}
        onChange={onComment}
        disabled={submitting}
      >
        <div className={grid.shotStage} data-slot="review-shot-stage">
          <img
            src={fileUrl + picture}
            alt={routeOf(picture)}
            onError={onError}
          />
        </div>
      </ScreenshotPins>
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
    const current = withWriting(comments);
    if (current.length === 0) return false;
    const sent = await onSubmit({
      decision: "changes",
      version,
      message: feedbackMessage(current, words),
    });
    if (sent) onComment(NO_COMMENTS);
    return sent;
  };
  useComposerBridge(
    reviewComposerConfig({
      pins,
      submitting,
      onClear: () => onComment(NO_COMMENTS),
      onSend: sendPins,
    }),
  );
  const markFailed = (shot: string) =>
    setFailed((current) =>
      current.has(shot) ? current : new Set(current).add(shot),
    );
  const listed = files.shots?.length ? files.shots : undefined;
  const shots = listed?.some((shot) => !failed.has(shot)) ? listed : undefined;
  const picture = shots?.find(
    (shot) => !failed.has(shot) && `#/${routeOf(shot)}` === hash,
  );
  const live = device ?? (picture === undefined ? "desktop" : null);
  const open = (next: string) => {
    setHash(next);
    setDevice(null);
  };
  let page = (
    <div className={`${styles.stage} ${live === "phone" ? grid.phone : ""}`}>
      <PageFrame
        files={{ ...files, url: files.url + hash }}
        title={text.title}
      />
    </div>
  );
  const inGrid = shots !== undefined && hash === "";
  if (inGrid)
    page = (
      <div
        className={grid.scroll}
        data-slot="review-grid"
        ref={(element) => {
          if (element !== null) element.scrollTop = scrollRef.current;
        }}
        onScroll={(event) => {
          scrollRef.current = event.currentTarget.scrollTop;
        }}
      >
        {shots.map((shot) => (
          <button
            key={shot}
            type="button"
            className={grid.tile}
            onClick={() => open(`#/${routeOf(shot)}`)}
          >
            {failed.has(shot) ? (
              <span className={grid.tileFallback} aria-hidden="true">
                <Monitor size={20} />
              </span>
            ) : (
              <img
                src={files.url + shot}
                alt=""
                loading="lazy"
                onError={() => markFailed(shot)}
              />
            )}
            {routeOf(shot).replaceAll("/", " · ")}
          </button>
        ))}
      </div>
    );
  else if (picture !== undefined && live === null)
    page = (
      <ShotStage
        fileUrl={files.url}
        picture={picture}
        comments={comments}
        submitting={submitting}
        onComment={onComment}
        onError={() => markFailed(picture)}
      />
    );
  return (
    <section
      className={styles.review}
      data-slot="mockup-review"
      aria-label={text.title}
    >
      {page}
      <div className={styles.dock} data-slot="review-dock">
        <div
          className={styles.toolbar}
          data-slot="review-toolbar"
          role="toolbar"
          aria-label={text.actions}
        >
          {hash === "" ? null : (
            <Button
              {...TOOL}
              variant="ghost"
              aria-label={text.back}
              title={text.back}
              onClick={() => open("")}
            >
              <ArrowLeft size={16} aria-hidden="true" />
            </Button>
          )}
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
      </div>
    </section>
  );
}

export default MockupReview;
