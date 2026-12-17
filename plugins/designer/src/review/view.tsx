import type {
  ReviewedDesign,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { useRef, useState, type RefObject } from "react";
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
import { dockFade } from "@corbits-builder/plugin-ui/dock-fade";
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
    <div className={`${grid.shotScroll} ${dockFade.scroller}`}>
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
 * Names the opened picture. A live page can be clicked through to other screens without telling us,
 * so it keeps the general title. Without `onBack` there is no gallery to return to.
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
    <header className={styles.enlarged}>
      {onBack === undefined ? null : (
        <button
          type="button"
          className={styles.back}
          aria-label={text.back}
          title={text.back}
          onClick={onBack}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
      )}
      <h2 className={styles.enlargedName}>
        {live ? text.title : nameOf(shot)}
      </h2>
    </header>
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
  return (
    <div
      className={`${grid.scroll} ${dockFade.scroller}`}
      data-slot="review-grid"
      ref={(element) => {
        if (element !== null) element.scrollTop = scrollRef.current;
      }}
      onScroll={(event) => {
        scrollRef.current = event.currentTarget.scrollTop;
      }}
    >
      <h2 className={grid.title}>{text.title}</h2>
      <p className={grid.intro}>{text.intro}</p>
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
  let page = (
    <div
      className={`${styles.stage} ${dockFade.clear} ${live === "phone" ? grid.phone : ""}`}
    >
      <PageFrame
        files={{ ...files, url: files.url + effectiveHash }}
        title={text.title}
      />
    </div>
  );
  const inGrid = shots !== undefined && effectiveHash === "";
  if (inGrid)
    page = (
      <Gallery
        fileUrl={files.url}
        shots={shots}
        failed={failed}
        scrollRef={scrollRef}
        onOpen={(shot) => open(hashOf(shot))}
        onFail={markFailed}
      />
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
      <div className={styles.dock} data-slot="review-dock">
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
      </div>
    </section>
  );
}

export default MockupReview;
