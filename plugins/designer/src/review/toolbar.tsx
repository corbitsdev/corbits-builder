import { Button } from "@corbits/react-ui";
import { Download, MessageSquarePlus, Monitor, Smartphone } from "lucide-react";
import { PageAside } from "@corbits-builder/plugin-ui/page";
import { sizeText, spoken } from "@corbits-builder/plugin-ui/form-factors";
import type { FormFactorSize } from "@corbits-builder/schemas/artifact";
import { text } from "./definition.ts";
import grid from "./grid.module.css";
import styles from "./view.module.css";

export type ReviewView = "desktop" | "phone" | "comment";

const DEVICES = [
  { id: "desktop", icon: <Monitor size={16} aria-hidden="true" /> },
  { id: "phone", icon: <Smartphone size={16} aria-hidden="true" /> },
] as const;

const TOOL = {
  type: "button",
  size: "icon",
  className: styles.toolButton,
} as const;

/** The opened screen's actions, floating at the page's side. */
export function ReviewToolbar({
  download,
  commenting,
  view,
  onView,
  sizes,
  size,
  onSize,
}: {
  download: string;
  /** Left out where the screen takes no comments. */
  commenting: boolean | undefined;
  /** How a web page is shown; left out in the overview, and for a form factor, which has sizes. */
  view: ReviewView | undefined;
  onView: (view: ReviewView) => void;
  sizes: readonly FormFactorSize[];
  size: FormFactorSize | undefined;
  onSize: (index: number) => void;
}) {
  return (
    <PageAside>
      <div
        className={styles.asideGroup}
        data-slot="review-toolbar"
        role="toolbar"
        aria-label={text.actions}
      >
        {commenting !== undefined && (
          <div className={styles.toolbar}>
            <Button
              type="button"
              variant={commenting ? "secondary" : "ghost"}
              size="md"
              className={`${styles.toolButton} ${styles.commentButton}`}
              aria-label={text.commentTitle}
              title={text.commentTitle}
              aria-pressed={commenting}
              onClick={() => onView(commenting ? "desktop" : "comment")}
            >
              <MessageSquarePlus size={16} aria-hidden="true" />
              <span>{text.comment}</span>
            </Button>
          </div>
        )}
        <div className={styles.toolbar}>
          {sizes.length > 1 &&
            sizes.map((each, index) => (
              <Button
                key={each.name}
                type="button"
                size="md"
                className={`${styles.toolButton} ${grid.sizeButton}`}
                variant={each === size ? "secondary" : "ghost"}
                aria-label={text.showAt(sizeText(each))}
                title={text.showAt(sizeText(each))}
                aria-pressed={each === size}
                onClick={() => onSize(index)}
              >
                {spoken(each.name)}
              </Button>
            ))}
          {view !== undefined &&
            DEVICES.map(({ id, icon }) => (
              <Button
                key={id}
                {...TOOL}
                variant={view === id ? "secondary" : "ghost"}
                aria-label={text[id]}
                title={text[id]}
                aria-pressed={view === id}
                onClick={() => onView(id)}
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
              href={download}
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
  );
}
