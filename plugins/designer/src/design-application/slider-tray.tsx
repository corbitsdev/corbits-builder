import { useContext, useState, useSyncExternalStore } from "react";
import { Button } from "@corbits/react-ui";
import { PanelBottomClose, SlidersHorizontal } from "lucide-react";
import { ComposerBridgeContext } from "@corbits-builder/plugin-ui/composer-bridge";
import type { Position, SliderId } from "../aesthetic/schema.ts";
import { AestheticSlider } from "../aesthetic/slider.tsx";
import type { scorecard } from "../aesthetic/traits.ts";
import { text } from "./definition.ts";
import styles from "./slider-tray.module.css";

const words = text.steps.scorecard;

// On a phone, above all with its keyboard up, the cards and the open sliders do not both fit. The
// keyboard changes the height of the visual viewport only, so a media query does not see it.
const isShort = () => (window.visualViewport?.height ?? Infinity) <= 700;
const onHeight = (changed: () => void) => {
  window.visualViewport?.addEventListener("resize", changed);
  return () => window.visualViewport?.removeEventListener("resize", changed);
};

/** The scorecard's sliders, in the prompt box, folding to one line that says where they are. */
export function SliderTray({
  sections,
  onMove,
  disabled,
}: {
  sections: ReturnType<typeof scorecard>;
  onMove: (slider: SliderId, position: Position) => void;
  disabled: boolean;
}) {
  const renderPanel = useContext(ComposerBridgeContext)?.renderPanel ?? null;
  const short = useSyncExternalStore(onHeight, isShort, () => false);
  const [chosen, setFolded] = useState<boolean>();
  const folded = chosen ?? short;
  const toggle = folded ? words.adjust : words.hide;
  const tray = (
    <section
      className={styles.tray}
      aria-label={words.feel}
      data-slot="slider-tray"
    >
      <header className={styles.head} data-folded={folded || undefined}>
        <h3 className={styles.title}>{words.feel}</h3>
        {folded && (
          <p className={styles.summary}>
            {sections.map(({ lead }) => lead).join(" · ")}
          </p>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={folded ? undefined : styles.iconOnly}
          aria-label={toggle}
          title={toggle}
          aria-expanded={!folded}
          onClick={() => setFolded(!folded)}
        >
          {folded ? (
            <>
              <SlidersHorizontal aria-hidden="true" />
              <span className={styles.adjust}>{words.adjust}</span>
            </>
          ) : (
            <PanelBottomClose aria-hidden="true" />
          )}
        </Button>
      </header>
      {!folded && (
        <div className={styles.sliders}>
          {sections.map(({ id, slider, position }) => (
            <AestheticSlider
              key={id}
              {...slider}
              position={position}
              onMove={(next) => onMove(id, next)}
              disabled={disabled}
            />
          ))}
        </div>
      )}
    </section>
  );
  // Away from a prompt box, such as in a story, the tray stands where it is drawn.
  return renderPanel === null ? tray : renderPanel(tray);
}
