import type {
  ReviewedDesign,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { useCallback, useState } from "react";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { ScreenSettledLine } from "@corbits-builder/plugin-ui/screen-card";
import { text as tweakText } from "../tweak/definition.ts";
import { TweakPanel } from "../tweak/panel.tsx";
import { text } from "./definition.ts";
import type { Input, Output } from "./schema.ts";
import styles from "./view.module.css";

export type Host = {
  design: ReviewedDesign | null;
};

type Props = ScreenViewProps<
  typeof Input.infer,
  typeof Output.infer,
  typeof Input.infer,
  Host
>;

/**
 * The design exactly as it was filed, filling the page, for the person to try. Approving it and
 * saying what to change both happen in the prompt box.
 */
function MockupReview({
  answer,
  act,
  submitting,
  prepared: { input, resources: host },
}: Props) {
  const [tweaking, setTweaking] = useState(false);
  const close = useCallback(() => setTweaking(false), []);
  if (answer !== undefined)
    return <ScreenSettledLine>{text.approved}</ScreenSettledLine>;
  if (host === undefined || host.design === null)
    return <p className={styles.note}>{text.noDesign}</p>;
  const { files, approval } = host.design;
  // Only an option waiting on the person is theirs to change here; an approved design is not.
  const option = "option" in approval ? approval.option : undefined;
  return (
    <section
      className={styles.review}
      data-slot="mockup-review"
      aria-label={text.title}
    >
      <header className={styles.header}>
        <p className={styles.note}>{input.note ?? text.intro}</p>
        <span className={styles.links}>
          {option === undefined || act === undefined ? null : (
            <button
              type="button"
              className={styles.tweak}
              aria-expanded={tweaking}
              onClick={() => setTweaking(!tweaking)}
            >
              {tweakText.open}
            </button>
          )}
          <a className={styles.download} href={files.download}>
            {text.download}
          </a>
        </span>
      </header>
      <div className={styles.stage}>
        <PageFrame files={files} title={text.title} />
        {tweaking && option !== undefined && act !== undefined ? (
          <TweakPanel
            design={option}
            act={act}
            busy={submitting}
            onClose={close}
          />
        ) : null}
      </div>
    </section>
  );
}

export default MockupReview;
