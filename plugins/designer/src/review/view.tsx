import type {
  ReviewedDesign,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import {
  Fragment,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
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
  SizedFrame,
  SizeIcon,
  sizesOf,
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
import {
  formFactorKey,
  formFactorLabel,
} from "@corbits-builder/schemas/form-factor";
import { StepHeading } from "../step-heading.tsx";
import {
  oneDesign,
  shownDesigns,
  type ReviewResources,
  type ShownDesign,
} from "./covers.ts";
import { parseFeedback, text } from "./definition.ts";
import grid from "./grid.module.css";
import type { Input, Output, ReviewDesign } from "./schema.ts";
import styles from "./view.module.css";

export type Host = ReviewResources;

type Answer = Output;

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

const TOOL = {
  type: "button",
  size: "icon",
  className: styles.toolButton,
} as const;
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

const labelOf = ({ formFactors }: ReviewDesign) =>
  formFactors
    .map((choice) => formFactorLabel(formFactorKey(choice)))
    .join(", ");

/** What the person decided: the approval, or what to change in each design, under its name when there are several. */
function ReviewSettled({
  answer,
  input: { designs = [] },
  host,
}: {
  answer: Answer;
  input: typeof Input.infer;
  host: Host | undefined;
}) {
  if (answer.decision === "approved")
    return <ScreenSettledLine>{text.approved}</ScreenSettledLine>;
  const nameOfOption = (option: string) => {
    const design = designs.find((each) => each.option === option);
    return design === undefined ? option : labelOf(design);
  };
  const { changes = [], options = [], message, version, option } = answer;
  return (
    <>
      {options.length === 0 ? null : (
        <ScreenSettledLine>
          {text.approvedSome(options.map((each) => nameOfOption(each.option)))}
        </ScreenSettledLine>
      )}
      {message === undefined || version === undefined ? null : (
        <ChangesSettled
          message={message}
          version={version}
          option={option}
          design={host?.design ?? null}
        />
      )}
      {changes.map((change) => (
        <Fragment key={change.option}>
          <ScreenSettledLine>{nameOfOption(change.option)}</ScreenSettledLine>
          <ChangesSettled
            {...change}
            design={
              host?.designs.find(
                ({ approval }) =>
                  "option" in approval && approval.option === change.option,
              ) ?? null
            }
          />
        </Fragment>
      ))}
    </>
  );
}

/**
 * What the person asked to change: each pin on a thumbnail of its screen, the dot where they put
 * it, then any trailing words they typed.
 */
function ChangesSettled({
  message,
  version,
  option,
  design,
}: {
  message: string;
  version: number;
  option?: string | undefined;
  design: ReviewedDesign | null;
}) {
  const { pins, words } = parseFeedback(message);
  if (pins.length === 0)
    return <ScreenSettledLine>{words || text.sendChanges}</ScreenSettledLine>;
  const base = reviewedFolderUrl(design, version, option);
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
    prepared: { input, resources: host },
  } = props;
  if (answer !== undefined)
    return <ReviewSettled answer={answer} input={input} host={host} />;
  const several = host === undefined ? [] : shownDesigns(input, host.designs);
  if (several.length > 1) return <AllDesigns {...props} shown={several} />;
  const design = host === undefined ? null : oneDesign(input, host);
  if (design === null) return <p className={styles.note}>{text.noDesign}</p>;
  return (
    <Review
      key={design.files.url}
      design={design}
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

type ScreensProps = {
  files: ReviewedDesign["files"];
  shots: readonly string[];
  failed: ReadonlySet<string>;
  onOpen: (shot: string) => void;
  onFail: (shot: string) => void;
};

/** The page of one design's screens. The parent keeps the scroll position for Back. */
function Gallery({
  scrollRef,
  ...screens
}: ScreensProps & { scrollRef: RefObject<number> }) {
  usePageScroll(scrollRef);
  return (
    <div className={grid.gallery} data-slot="review-grid">
      <StepHeading title={text.title} intro={text.intro} />
      <Screens {...screens} />
    </div>
  );
}

/** Every screen's pictures under its name, in the proportions of the design's form factor. */
function Screens({ files, shots, failed, onOpen, onFail }: ScreensProps) {
  const size = sizesOf(files)?.[0];
  return (
    <>
      {[...Map.groupBy(shots, screenKeyOf)].map(([key, states]) => (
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
                      {size ? <SizeIcon size={size} /> : <Monitor size={20} />}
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
      ))}
    </>
  );
}

/** Each screen opens live at its default size, with a toggle to pin comments on its picture; without pictures, the live page alone. */
function Review({
  design,
  comments,
  onComment,
  onSubmit,
  submitting,
  start = "",
  onAll,
}: {
  design: ReviewedDesign;
  comments: Comments;
  onComment: (comments: Comments) => void;
  onSubmit: (output: Answer) => Promise<boolean>;
  submitting: boolean;
  /** The screen it opens on, when a review of several designs opened it. */
  start?: string;
  /** Goes back to all the designs, when the review is of several. */
  onAll?: () => void;
}) {
  const { files, version } = design;
  const [hash, setHash] = useState(start);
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
  const listed = files.shots?.length ? files.shots : undefined;
  const shots = listed?.some((shot) => !failed.has(shot)) ? listed : undefined;
  const onlyShot = listed?.length === 1 ? listed[0] : undefined;
  const effectiveHash = onlyShot === undefined ? hash : hashOf(onlyShot);
  const opened = listed?.find((shot) => hashOf(shot) === effectiveHash);
  const picture =
    opened === undefined || failed.has(opened) ? undefined : opened;
  const ownSizes = sizesOf(files);
  const sizes = ownSizes ?? PAGE_SIZES;
  const size =
    sizes.find(({ name }) => name === sizeName) ?? sizes[0] ?? DESKTOP;
  // Each picture is taken at the first size, so comments go on at that size alone.
  const [pictured = DESKTOP] = sizes;
  const canComment = picture !== undefined && size === pictured;
  const inGrid = shots !== undefined && effectiveHash === "";
  const commenting = pinning && canComment;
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
    setHash(hashOf(first.target));
    setSizeName(undefined);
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
      {opened === undefined && onAll === undefined ? null : (
        <EnlargedHeader
          shot={opened ?? ""}
          live={!commenting}
          onBack={
            onAll ??
            (shots !== undefined && shots.length > 1
              ? () => open("")
              : undefined)
          }
        />
      )}
      {page}
      {picture !== undefined && !canComment && (
        <PageFoot>
          <p className={styles.footNote} role="status">
            {text.commentOnlyAt(pictured.name)}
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
          {canComment && (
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
            {!inGrid &&
              sizes.length > 1 &&
              sizes.map((item) => (
                <Button
                  key={item.name}
                  {...TOOL}
                  variant={item === size ? "secondary" : "ghost"}
                  aria-label={text.trySize(item.name)}
                  title={text.trySize(item.name)}
                  aria-pressed={item === size}
                  onClick={() => {
                    setSizeName(item.name);
                    setPinning(false);
                  }}
                >
                  <SizeIcon size={item} />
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
      </PageAside>
    </section>
  );
}

// Two designs can each have a home.png, so in a review of several a comment's picture is kept with its
// design and version in front. They are taken off again wherever one design is shown.
const pinPrefix = ({ option, version }: ReviewDesign) =>
  `${option}@${String(version)}/`;

function commentsOn(all: Comments, design: ReviewDesign): Comments {
  const prefix = pinPrefix(design);
  const mine = all.comments.filter(({ target }) => target.startsWith(prefix));
  const bare = <Pin extends { target: string }>(pin: Pin): Pin => ({
    ...pin,
    target: pin.target.slice(prefix.length),
  });
  const { writing } = all;
  const here =
    writing?.kind === "new"
      ? writing.pin.target.startsWith(prefix)
      : mine.some(({ id }) => id === writing?.id);
  if (writing === null || !here)
    return { comments: mine.map(bare), writing: null };
  return {
    comments: mine.map(bare),
    writing:
      writing.kind === "new" ? { ...writing, pin: bare(writing.pin) } : writing,
  };
}

function withCommentsOn(
  all: Comments,
  design: ReviewDesign,
  { comments, writing }: Comments,
): Comments {
  const prefix = pinPrefix(design);
  const named = <Pin extends { target: string }>(pin: Pin): Pin => ({
    ...pin,
    target: prefix + pin.target,
  });
  return {
    comments: [
      // Words being typed on another design are kept as its comment.
      ...withWriting(all).filter(({ target }) => !target.startsWith(prefix)),
      ...comments.map(named),
    ],
    writing:
      writing?.kind === "new"
        ? { ...writing, pin: named(writing.pin) }
        : writing,
  };
}

/** The changes the comments on these designs ask for, with any words typed after them. */
export function changesFrom(
  shown: readonly ReviewDesign[],
  all: Comments,
  words = "",
): NonNullable<Answer["changes"]> {
  return shown.flatMap((design) => {
    const pins = withWriting(commentsOn(all, design));
    const { option, version } = design;
    return pins.length === 0
      ? []
      : [{ option, version, message: feedbackMessage(pins, words) }];
  });
}

/** Approving one of several designs, with the changes already pinned to the others. */
export function approvalOfOne(
  { option, version }: ReviewDesign,
  shown: readonly ReviewDesign[],
  all: Comments,
): Answer {
  const changes = changesFrom(
    shown.filter((each) => each.option !== option),
    all,
  );
  const options = [{ option, version }];
  return changes.length === 0
    ? { decision: "approved", options }
    : { decision: "changes", options, changes };
}

/**
 * A review of several designs: a section for each, headed by its form factor, with an Approve of its
 * own. The room's Approve approves them all.
 */
function AllDesigns({
  shown,
  ...props
}: Props & { shown: readonly ShownDesign[] }) {
  const { draft, submitting } = props;
  const [opened, setOpened] = useState<{ option: string; hash: string }>();
  const [failed, setFailed] = useState<ReadonlySet<string>>(EMPTY_FAILED);
  const scrollRef = useRef(0);
  const comments = draft.comments ?? NO_COMMENTS;
  const onComment = (next: Comments) =>
    props.setDraft({
      comments: { comments: [...next.comments], writing: next.writing },
    });
  const send = async (output: Answer) => {
    const sent = await props.submit(output);
    if (sent) onComment(NO_COMMENTS);
    return sent;
  };
  const sendPins = (words: string) =>
    send({
      decision: "changes",
      changes: changesFrom(shown, comments, words),
    });
  const one = shown.find(({ option }) => option === opened?.option);
  if (one !== undefined)
    return (
      <Review
        key={one.design.files.url}
        design={one.design}
        comments={commentsOn(comments, one)}
        onComment={(next) => onComment(withCommentsOn(comments, one, next))}
        onSubmit={({ message = "" }) =>
          send({
            decision: "changes",
            changes: [
              { option: one.option, version: one.version, message },
              ...changesFrom(
                shown.filter((each) => each !== one),
                comments,
              ),
            ],
          })
        }
        submitting={submitting}
        start={opened?.hash ?? ""}
        onAll={() => setOpened(undefined)}
      />
    );
  return (
    <AllDesignsPage
      shown={shown}
      comments={comments}
      failed={failed}
      scrollRef={scrollRef}
      submitting={submitting}
      onOpen={(option, hash) => setOpened({ option, hash })}
      onFail={(shot) => setFailed((current) => new Set(current).add(shot))}
      onApprove={(design) => {
        void send(approvalOfOne(design, shown, comments));
      }}
      onClear={() => onComment(NO_COMMENTS)}
      onSend={sendPins}
    />
  );
}

function AllDesignsPage({
  shown,
  comments,
  failed,
  scrollRef,
  submitting,
  onOpen,
  onFail,
  onApprove,
  onClear,
  onSend,
}: {
  shown: readonly ShownDesign[];
  comments: Comments;
  failed: ReadonlySet<string>;
  scrollRef: RefObject<number>;
  submitting: boolean;
  onOpen: (option: string, hash: string) => void;
  onFail: (optionAndShot: string) => void;
  onApprove: (design: ShownDesign) => void;
  onClear: () => void;
  onSend: (words: string) => Promise<boolean>;
}) {
  usePageScroll(scrollRef);
  const pinned = shown.map((design) => ({
    option: design.option,
    pins: withWriting(commentsOn(comments, design)),
  }));
  useComposerBridge(
    reviewComposerConfig({
      comments: { comments: pinned.flatMap(({ pins }) => pins), writing: null },
      submitting,
      onShow: () => {
        const first = pinned.find(({ pins }) => pins.length > 0);
        const target = first?.pins[0]?.target;
        if (first !== undefined && target !== undefined)
          onOpen(first.option, hashOf(target));
      },
      onClear,
      onSend,
    }),
  );
  return (
    <div className={grid.gallery} data-slot="review-grid">
      <StepHeading title={text.title} intro={text.intro} />
      {shown.map((covered) => {
        const { option, design } = covered;
        const { files } = design;
        const { shots = [] } = files;
        const label = labelOf(covered);
        return (
          <section key={option} className={grid.design} aria-label={label}>
            <header className={grid.designHead}>
              <h2 className={grid.designName}>{label}</h2>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting}
                aria-label={text.approveOneNamed(label)}
                onClick={() => onApprove(covered)}
              >
                {text.approveOne}
              </Button>
            </header>
            {shots.length === 0 ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpen(option, "")}
              >
                {text.open}
              </Button>
            ) : (
              <Screens
                files={files}
                shots={shots}
                failed={
                  new Set(shots.filter((shot) => failed.has(option + shot)))
                }
                onOpen={(shot) => onOpen(option, hashOf(shot))}
                onFail={(shot) => onFail(option + shot)}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}

export default MockupReview;
