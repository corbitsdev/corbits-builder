import { useContext, useState } from "react";
import { Button } from "@corbits/react-ui";
import { PanelBottomClose, SlidersHorizontal } from "lucide-react";
import { ComposerBridgeContext } from "@corbits-builder/plugin-ui/composer-bridge";
import type { SliderValues } from "../aesthetic/schema.ts";
import { AestheticSlider } from "../aesthetic/slider.tsx";
import { scorecard, SLIDERS } from "../aesthetic/traits.ts";
import { text } from "./definition.ts";
import { changesLost, movedSliders, slidersOf, type Draft } from "./guided.ts";
import styles from "./slider-tray.module.css";

const words = text.steps.scorecard;

/**
 * The scorecard's sliders, in the prompt box above the typing row, folding to one line that says where they are.
 * A slider that would take back changes from comments waits for a yes first.
 */
export function SliderTray({
  draft,
  setDraft,
  disabled,
}: {
  draft: Draft;
  setDraft: (change: Draft) => void;
  disabled: boolean;
}) {
  const renderPanel = useContext(ComposerBridgeContext)?.renderPanel ?? null;
  const [folded, setFolded] = useState(false);
  const [asked, setAsked] = useState<SliderValues | null>(null);
  const { values } = slidersOf(draft);
  const sections = scorecard(values, draft.overrides?.cardOverrides);
  const lost = asked === null ? [] : changesLost(draft, asked);
  const titles = sections
    .flatMap(({ cards }) => cards)
    .filter(({ key }) => lost.includes(key))
    .map(({ title }) => title);
  const move = (next: SliderValues) => {
    setAsked(null);
    setDraft(movedSliders(draft, next));
  };
  const toggle = folded ? words.adjust : words.hide;
  const tray = (
    <section
      className={styles.tray}
      aria-label={words.feel}
      data-slot="slider-tray"
    >
      <header className={styles.head}>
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
          onClick={() => {
            setAsked(null);
            setFolded(!folded);
          }}
        >
          {folded ? (
            <>
              <SlidersHorizontal aria-hidden="true" />
              {words.adjust}
            </>
          ) : (
            <PanelBottomClose aria-hidden="true" />
          )}
        </Button>
      </header>
      {asked !== null && titles.length > 0 && (
        <div className={styles.warning} role="alert" data-slot="slider-warning">
          <p>{words.resets(titles.join(", "))}</p>
          <div className={styles.choices}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => move(asked)}
            >
              {words.move}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => setAsked(null)}
            >
              {words.keep}
            </Button>
          </div>
        </div>
      )}
      {!folded && (
        <div className={styles.sliders}>
          {SLIDERS.map(({ id, ...axis }) => (
            <AestheticSlider
              key={id}
              label={axis.label}
              left={axis.left}
              right={axis.right}
              captions={axis.captions}
              position={values[id]}
              onMove={(position) => {
                const next = { ...values, [id]: position };
                if (changesLost(draft, next).length > 0) setAsked(next);
                else if (position === values[id]) setAsked(null);
                else move(next);
              }}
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
