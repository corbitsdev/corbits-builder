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
import { Download, MessageSquarePlus, Monitor } from "lucide-react";
import {
  CommentArea,
  CommentLayer,
} from "@corbits-builder/plugin-ui/comment-layer";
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
  defaultPictures,
  pictureAt,
  pictureOf,
  SizeButtons,
  SizedFrame,
  SizeIcon,
  sizesFor,
  sizeStyle,
} from "@corbits-builder/plugin-ui/design-size";
import {
  PageAside,
  PageBack,
  PageBounded,
  PageFoot,
  PageTop,
  usePageScroll,
} from "@corbits-builder/plugin-ui/page";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { ScreenSettledLine } from "@corbits-builder/plugin-ui/screen-card";
import { StepHeading } from "../step-heading.tsx";
import { parseFeedback, text } from "./definition.ts";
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

type PinStyle = CSSProperties & {
  "--pin-x": string;
  "--pin-y": string;
};

// A design filed without form factors is a web page: it fills the stage, or is narrowed to a phone.
const DESKTOP = { name: "desktop", width: 1280, height: 800 };
const PAGE_SIZES = [DESKTOP, { name: "phone", width: 390, height: 844 }];

const EMPTY_FAILED: ReadonlySet<string> = new Set();

const routeOf = (shot: string) => shot.slice(".shots/".length, -".png".length);

const hashOf = (shot: string) => `#/${routeOf(shot)}`;

const spoken = (name: string) => {
  const words = name.replaceAll(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const screenKeyOf = (shot: string) => pictureOf(shot).screen;

const stateOf = (shot: string) => {
  const route = routeOf(shot);
  const slash = route.indexOf("/");
  return slash === -1 ? text.defaultState : spoken(route.slice(slash + 1));
};

const nameOf = (shot: string) => {
  const { base, size } = pictureOf(shot);
  const screen = spoken(screenKeyOf(base));
  const state = stateOf(base);
  const name =
    state === text.defaultState ? screen : text.enlarged(screen, state);
  return size === undefined ? name : text.atSize(name, size);
};

export function feedbackMessage(
  pins: readonly Comment[],
  words: string,
): string {
  const lines = pins.map(({ target, at, text: note }) =>
    text.commentLine(
      target,
      at.x,
      at.y,
      note.trim().replace(/\r\n?/g, "\n").replace(/\n/g, "\n  "),
    ),
  );
  const typed = words.trim();
  return typed === "" ? lines.join("\n") : `${lines.join("\n")}\n\n${typed}`;
}

export function reviewComposerConfig({
  comments,
  submitting,
  commenting = false,
  onShow,
  onClear,
  onSend,
}: {
  comments: Comments;
  submitting: boolean;
  commenting?: boolean;
  onShow: () => void;
  onClear: () => void;
  onSend: (words: string) => boolean | Promise<boolean>;
}): ComposerBridgeConfig {
  if (withWriting(comments).length === 0) {
    return commenting ? { placeholder: text.commentHint } : {};
  }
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

/**
 * The folder URL for the version the person reviewed. Filed option versions sit side by side
 * under one folder id, so a later revision of the same option still reaches the reviewed
 * version's screenshots. When the active design is a different option, no thumbnail is shown.
 */
function reviewedFolderUrl(
  design: ReviewedDesign | null,
  version: number,
  option?: string,
): string | undefined {
  if (design === null) return undefined;
  const currentOption =
    "option" in design.approval ? design.approval.option : undefined;
  if (option !== currentOption) return undefined;
  if (design.version === version) return design.files.url;
  if (currentOption === undefined) return undefined;
  return new URL(`../${String(version)}/`, design.files.url).href;
}

/**
 * What the person asked to change: each pin on a thumbnail of its screen, the dot where they put
 * it, then any trailing words they typed.
 */
function ReviewSettled({
  answer,
  design,
}: {
  answer: Answer;
  design: ReviewedDesign | null;
}) {
  if (answer.decision === "approved")
    return <ScreenSettledLine>{text.approved}</ScreenSettledLine>;
  const { pins, words } = parseFeedback(answer.message ?? "");
  if (pins.length === 0)
    return <ScreenSettledLine>{words || text.sendChanges}</ScreenSettledLine>;
  const base = reviewedFolderUrl(design, answer.version, answer.option);
  return (
    <>
      <ul className={styles.pinned}>
        {pins.map((pin, index) => {
          const pinStyle: PinStyle = {
            "--pin-x": `${String(pin.x)}%`,
            "--pin-y": `${String(pin.y)}%`,
          };
          return (
            <li key={`${String(index)}:${pin.target}`}>
              {base === undefined ? null : (
                <Attachments variant="tiles" className={styles.pinAttachments}>
                  <Attachment
                    className={styles.pinTile}
                    // The picture is cropped toward the pin by the percentages that place the dot,
                    // so the dot marks the spot whatever the screenshot's shape.
                    style={pinStyle}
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
              <div className={styles.pinBody}>
                <p className={styles.pinScreen}>{nameOf(pin.target)}</p>
                <p className={styles.pinText}>{pin.text}</p>
              </div>
            </li>
          );
        })}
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
      {/* The layer is as wide as the page, so a comment on a watch's picture is not squeezed into it. */}
      <CommentLayer
        words={text}
        value={comments}
        onChange={onComment}
        disabled={submitting}
      >
        <div className={grid.shotStage} data-slot="review-shot-stage">
          <CommentArea target={picture} label={routeOf(picture)}>
            <img
              src={fileUrl + picture}
              alt={routeOf(picture)}
              onError={onError}
            />
          </CommentArea>
        </div>
      </CommentLayer>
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

/** Every screen's pictures under its name, each in the proportions of the screen's form factor. The parent keeps the scroll position for Back. */
function Gallery({
  files,
  shots,
  failed,
  scrollRef,
  onOpen,
  onFail,
}: {
  files: ReviewedDesign["files"];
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
      {[...Map.groupBy(shots, screenKeyOf)].map(([key, states]) => {
        const size = sizesFor(files, states[0])?.[0];
        return (
          <section key={key} className={grid.screen}>
            <h3 className={grid.screenName}>
              {spoken(key)}
              <span className={grid.count}>{text.states(states.length)}</span>
            </h3>
            <ul
              className={grid.tiles}
              data-sized={size && ""}
              style={size && sizeStyle(size)}
            >
              {states.map((shot) => (
                <li key={shot}>
                  <button
                    type="button"
                    className={grid.tile}
                    onClick={() => onOpen(shot)}
                  >
                    {failed.has(shot) ? (
                      <span className={grid.tileFallback} aria-hidden="true">
                        {size ? (
                          <SizeIcon size={size} />
                        ) : (
                          <Monitor size={20} />
                        )}
                      </span>
                    ) : (
                      <img
                        src={files.url + shot}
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
        );
      })}
    </div>
  );
}

/** Each screen opens live at its default size, with a toggle to pin comments on its picture at the size shown; without pictures, the live page alone. */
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
  const [sizeName, setSizeName] = useState<string>();
  const [pinning, setPinning] = useState(false);
  const [failed, setFailed] = useState<ReadonlySet<string>>(EMPTY_FAILED);
  const scrollRef = useRef(0);
  const pins = withWriting(comments);
  const sendPins = async (words: string) => {
    const sent = await onSubmit({
      decision: "changes",
      version,
      ...("option" in design.approval
        ? { option: design.approval.option }
        : {}),
      message: feedbackMessage(pins, words),
    });
    if (sent) onComment(NO_COMMENTS);
    return sent;
  };
  const markFailed = (shot: string) =>
    setFailed((current) =>
      current.has(shot) ? current : new Set(current).add(shot),
    );
  const pictures = defaultPictures(files.shots ?? []);
  const listed = pictures.length > 0 ? pictures : undefined;
  const shots = listed?.some((shot) => !failed.has(shot)) ? listed : undefined;
  const onlyShot = listed?.length === 1 ? listed[0] : undefined;
  const effectiveHash = onlyShot === undefined ? hash : hashOf(onlyShot);
  const opened = listed?.find((shot) => hashOf(shot) === effectiveHash);
  const ownSizes = sizesFor(files, opened);
  const sizes = ownSizes ?? PAGE_SIZES;
  const size =
    sizes.find(({ name }) => name === sizeName) ?? sizes[0] ?? DESKTOP;
  const taken =
    opened === undefined ? undefined : pictureAt(files, opened, size, sizes);
  const picture = taken === undefined || failed.has(taken) ? undefined : taken;
  const inGrid = shots !== undefined && effectiveHash === "";
  const commenting = pinning && picture !== undefined;
  const open = (next: string) => {
    setHash(next);
    setSizeName(undefined);
    setPinning(false);
  };
  // Showing the comments opens the first one's picture and its box, which scrolls into view. A second
  // open on the same pin would close it, so a box already open there stays as it is.
  const showComments = () => {
    const first = comments.comments[0];
    if (submitting || first === undefined) return;
    const target = pictureOf(first.target);
    setHash(hashOf(target.base));
    setSizeName(target.size);
    setPinning(true);
    const { writing } = comments;
    if (writing?.kind === "open" && writing.id === first.id) return;
    onComment(commented(comments, { kind: "open", id: first.id }));
  };
  useComposerBridge(
    reviewComposerConfig({
      comments,
      submitting,
      commenting,
      onShow: showComments,
      onClear: () => onComment(NO_COMMENTS),
      onSend: sendPins,
    }),
  );
  const live = (
    <PageFrame
      files={{ ...files, url: files.url + effectiveHash }}
      title={text.title}
    />
  );
  // The gallery is a page that scrolls; an opened screen, a picture or the live page, stands
  // between the top row and the prompt box, and scrolls itself.
  const page = inGrid ? (
    <Gallery
      files={files}
      shots={shots}
      failed={failed}
      scrollRef={scrollRef}
      onOpen={(shot) => open(hashOf(shot))}
      onFail={markFailed}
    />
  ) : (
    <PageBounded>
      {commenting && picture !== undefined ? (
        <ShotStage
          fileUrl={files.url}
          picture={picture}
          comments={comments}
          submitting={submitting}
          onComment={onComment}
          onError={() => {
            markFailed(picture);
            setPinning(false);
          }}
        />
      ) : ownSizes === undefined ? (
        <div
          className={
            size.name === "phone"
              ? `${styles.stage} ${grid.phone}`
              : styles.stage
          }
        >
          {live}
        </div>
      ) : (
        <SizedFrame size={size}>{live}</SizedFrame>
      )}
    </PageBounded>
  );
  return (
    <section data-slot="mockup-review" aria-label={text.title}>
      {opened === undefined ? null : (
        <EnlargedHeader
          shot={opened}
          live={!commenting}
          onBack={
            shots !== undefined && shots.length > 1 ? () => open("") : undefined
          }
        />
      )}
      {page}
      {opened !== undefined && taken === undefined && (
        <PageFoot>
          <p className={styles.footNote} role="status">
            {text.commentOnlyAt(sizes[0]?.name ?? DESKTOP.name)}
          </p>
        </PageFoot>
      )}
      <PageAside>
        <div
          className={styles.asideGroup}
          data-slot="review-toolbar"
          role="toolbar"
          aria-label={text.actions}
        >
          {picture !== undefined && (
            <div className={styles.toolbar}>
              <Button
                type="button"
                variant={commenting ? "secondary" : "ghost"}
                size="md"
                className={`${styles.toolButton} ${styles.commentButton}`}
                aria-label={text.commentTitle}
                title={text.commentTitle}
                aria-pressed={commenting}
                onClick={() => setPinning(!commenting)}
              >
                <MessageSquarePlus size={16} aria-hidden="true" />
                <span>{text.comment}</span>
              </Button>
            </div>
          )}
          <div className={styles.toolbar}>
            {!inGrid && (
              <SizeButtons
                sizes={sizes}
                size={size}
                onSize={({ name }) => {
                  setSizeName(name);
                  setPinning(false);
                }}
                label={text.trySize}
                className={styles.toolButton}
              />
            )}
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
      </PageAside>
    </section>
  );
}

export default MockupReview;
