import type { ReviewedDesign } from "@corbits-builder/plugin-ui/screen";
import { ScreenshotPins } from "@corbits-builder/plugin-ui/comment-layer";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import { PageBounded } from "@corbits-builder/plugin-ui/page";
import {
  type ShownDevice,
  DeviceStage,
  LivePage,
} from "@corbits-builder/plugin-ui/device";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { factorOfShot } from "@corbits-builder/plugin-ui/form-factors";
import { text } from "./definition.ts";
import grid from "./grid.module.css";
import styles from "./view.module.css";
import { type FormFactors, routeOf, nameOf } from "./shots.ts";

export type PinnedPicture = {
  fileUrl: string;
  picture: string;
  formFactors?: FormFactors;
  comments: Comments;
  submitting: boolean;
  onComment: (comments: Comments) => void;
  onError: () => void;
};

/** An opened picture that takes comments where it is clicked. */
function PinnedShot({
  fileUrl,
  picture,
  formFactors,
  comments,
  submitting,
  onComment,
  onError,
}: PinnedPicture) {
  const label =
    factorOfShot(formFactors, picture) === undefined
      ? routeOf(picture)
      : nameOf(picture, formFactors);
  return (
    <ScreenshotPins
      target={picture}
      label={label}
      words={text}
      value={comments}
      onChange={onComment}
      disabled={submitting}
    >
      <img src={fileUrl + picture} alt={label} onError={onError} />
    </ScreenshotPins>
  );
}

export function ShotStage(props: PinnedPicture) {
  return (
    <div className={grid.shotScroll}>
      <div className={grid.shotStage} data-slot="review-shot-stage">
        <PinnedShot {...props} />
      </div>
    </div>
  );
}

/**
 * An opened screen: on its device when the design is for form factors, otherwise in the page. It is
 * the live page, or the picture that takes comments.
 */
export function OpenedScreen({
  files,
  hash,
  device,
  route,
  pinned,
  phone,
}: {
  files: ReviewedDesign["files"];
  hash: string;
  device: ShownDevice | undefined;
  route: string;
  pinned: PinnedPicture | undefined;
  phone: boolean;
}) {
  if (device !== undefined)
    return (
      <PageBounded>
        <DeviceStage {...device}>
          {pinned === undefined ? (
            <LivePage files={files} route={route} {...device} />
          ) : (
            <PinnedShot {...pinned} />
          )}
        </DeviceStage>
      </PageBounded>
    );
  return (
    <PageBounded>
      {pinned === undefined ? (
        <div className={phone ? `${styles.stage} ${grid.phone}` : styles.stage}>
          <PageFrame
            files={{ ...files, url: files.url + hash }}
            title={text.title}
          />
        </div>
      ) : (
        <ShotStage {...pinned} />
      )}
    </PageBounded>
  );
}
