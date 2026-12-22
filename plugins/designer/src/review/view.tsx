import type {
  ReviewedDesign,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { useRef, useState, type CSSProperties } from "react";
import { Attachment, AttachmentPreview, Attachments } from "@corbits/react-ui";
import {
  commented,
  NO_COMMENTS,
  withWriting,
  writingOn,
  type Comment,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import {
  useComposerBridge,
  type ComposerBridgeConfig,
} from "@corbits-builder/plugin-ui/composer-bridge";
import { PageFoot } from "@corbits-builder/plugin-ui/page";
import {
  factorOfShot,
  sizeText,
} from "@corbits-builder/plugin-ui/form-factors";
import { ScreenSettledLine } from "@corbits-builder/plugin-ui/screen-card";
import { parseFeedback, text } from "./definition.ts";
import type { Input, Output } from "./schema.ts";
import grid from "./grid.module.css";
import styles from "./view.module.css";
import { type FormFactors, hashOf, nameOf, openedAt } from "./shots.ts";
import { type PinnedPicture, OpenedScreen } from "./opened.tsx";
import { EnlargedHeader } from "./header.tsx";
import { Gallery } from "./gallery.tsx";
import { type ReviewView, ReviewToolbar } from "./toolbar.tsx";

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

const EMPTY_FAILED: ReadonlySet<string> = new Set();

export function feedbackMessage(
  pins: readonly Comment[],
  words: string,
  formFactors?: FormFactors,
): string {
  const lines = pins.map(({ target, at, text: note }) =>
    text.commentLine(
      target,
      at.x,
      at.y,
      note.trim().replace(/\r\n?/g, "\n").replace(/\n/g, "\n  "),
      factorOfShot(formFactors, target)?.factor,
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
                      name: nameOf(pin.target, pin.on),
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
                <p className={styles.pinScreen}>{nameOf(pin.target, pin.on)}</p>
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

/** Each screen opens live on desktop, with a toggle to pin comments on its picture; without pictures, the live page alone. */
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
  const { formFactors } = files;
  const [hash, setHash] = useState("");
  const [view, setView] = useState<ReviewView>("desktop");
  const [sizeShown, setSizeShown] = useState(0);
  const [tab, setTab] = useState<string>();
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
      message: feedbackMessage(pins, words, formFactors),
    });
    if (sent) onComment(NO_COMMENTS);
    return sent;
  };
  const markFailed = (shot: string) =>
    setFailed((current) =>
      current.has(shot) ? current : new Set(current).add(shot),
    );
  const {
    listed,
    route,
    opened,
    picture,
    at,
    sizes,
    firstSize,
    size,
    device,
    pictured,
    hasGrid,
    inGrid,
  } = openedAt(files, hash, sizeShown, failed);
  const commenting = view === "comment" && pictured !== undefined;
  const canComment = view !== "phone" && pictured !== undefined;
  const open = (next: string) => {
    setHash(next);
    setView("desktop");
    setSizeShown(0);
  };
  // Back returns to the form factor of the screen being left, which showing comments may have changed.
  const back = () => {
    if (device !== undefined) setTab(device.factor.key);
    open("");
  };
  // Showing comments opens the first one's box on its picture, which scrolls into view. A second open on
  // the same pin would close it, so a box already open on that picture stays as it is.
  const showComments = () => {
    const first = comments.comments[0];
    if (submitting || first === undefined) return;
    const { target } = first;
    setHash(hashOf(target));
    setSizeShown(0);
    setView(
      listed.includes(target) && !failed.has(target) ? "comment" : "desktop",
    );
    if (writingOn(comments, target) !== null) return;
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
  const pinnedOn = (shot: string): PinnedPicture => ({
    fileUrl: files.url,
    picture: shot,
    formFactors,
    comments,
    submitting,
    onComment,
    onError: () => {
      markFailed(shot);
      setView("desktop");
    },
  });
  // The gallery is a page that scrolls; an opened screen, a picture or the live page, stands
  // between the top row and the prompt box, and scrolls itself.
  const page = inGrid ? (
    <Gallery
      fileUrl={files.url}
      shots={listed}
      formFactors={formFactors}
      failed={failed}
      scrollRef={scrollRef}
      tab={tab}
      onTab={setTab}
      onOpen={open}
      onFail={markFailed}
    />
  ) : (
    <OpenedScreen
      files={files}
      hash={route}
      device={device}
      route={at?.route ?? ""}
      pinned={commenting ? pinnedOn(pictured) : undefined}
      phone={view === "phone"}
    />
  );
  return (
    <section
      className={grid.opened}
      data-slot="mockup-review"
      aria-label={text.title}
    >
      {opened === undefined && at === undefined ? null : (
        <EnlargedHeader
          shot={opened ?? ""}
          formFactors={formFactors}
          device={device}
          live={!commenting}
          onBack={hasGrid ? back : undefined}
        />
      )}
      {page}
      {(view === "phone" || size !== firstSize) && picture !== undefined && (
        <PageFoot>
          <p className={styles.footNote} role="status">
            {firstSize === undefined
              ? text.commentDesktopOnly
              : text.commentAt(sizeText(firstSize))}
          </p>
        </PageFoot>
      )}
      <ReviewToolbar
        download={files.download}
        commenting={canComment ? commenting : undefined}
        view={inGrid || at !== undefined ? undefined : view}
        onView={setView}
        sizes={sizes}
        size={size}
        onSize={(index) => {
          setSizeShown(index);
          setView("desktop");
        }}
      />
    </section>
  );
}

export default MockupReview;
