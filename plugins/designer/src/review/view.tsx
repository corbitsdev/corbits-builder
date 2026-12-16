import type {
  ReviewedDesign,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { useCallback, useState } from "react";
import { Button } from "@corbits/react-ui";
import { Download, Palette } from "lucide-react";
import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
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
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const close = useCallback(() => {
    setTweaking(false);
    setHasUnsavedChanges(false);
  }, []);
  useComposerBridge({
    decisionBlock:
      answer === undefined && hasUnsavedChanges
        ? text.unsavedChanges
        : undefined,
  });
  if (answer !== undefined)
    return <ScreenSettledLine>{text.approved}</ScreenSettledLine>;
  if (host === undefined || host.design === null)
    return <p className={styles.note}>{text.noDesign}</p>;
  const { files, approval } = host.design;
  // Only an option waiting on the person is theirs to change here; an approved design is not.
  const option = "option" in approval ? approval.option : undefined;
  const canTweak = option !== undefined && act !== undefined;
  return (
    <section
      className={styles.review}
      data-slot="mockup-review"
      aria-label={text.title}
    >
      <header className={styles.header}>
        <p className={styles.note}>{input.note ?? text.intro}</p>
      </header>
      <div className={styles.stage}>
        <PageFrame files={files} title={text.title} />
      </div>
      <div className={styles.dock} data-slot="review-dock">
        {tweaking && canTweak ? (
          <TweakPanel
            design={option}
            act={act}
            busy={submitting}
            onClose={close}
            onUnsavedChange={setHasUnsavedChanges}
          />
        ) : null}
        <div
          className={styles.toolbar}
          data-slot="review-toolbar"
          role="toolbar"
          aria-label={text.actions}
        >
          {canTweak ? (
            <>
              <Button
                type="button"
                variant={tweaking ? "secondary" : "ghost"}
                size="icon"
                className={styles.toolButton}
                aria-label={tweakText.open}
                title={tweakText.open}
                aria-expanded={tweaking}
                aria-pressed={tweaking}
                onClick={() => setTweaking((open) => !open)}
              >
                <Palette size={16} aria-hidden="true" />
              </Button>
              <span className={styles.divider} aria-hidden="true" />
            </>
          ) : null}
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
