import { useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import {
  fontSheetsOf,
  type DesignNotes,
  type Look,
} from "@corbits-builder/schemas/theme-tokens";
import { ChoiceCards, type Recommendation } from "../choice-cards.tsx";
import { text } from "./definition.ts";
import { guidedSlidersOf, type Draft } from "./guided.ts";
import {
  STEP_SAMPLE,
  STEP_SAMPLE_SIZE,
  withoutHiddenBlur,
} from "./look-sample.ts";
import { homeOf, lookOf, pairingOptions, paletteOptions } from "./looks.ts";
import { pageInQuickDesign } from "./page-look.ts";
import { recommendedOn, type Element } from "./palettes-and-pairings.ts";
import { isPicked } from "./schema.ts";
import { ThemeCard } from "./theme-card.tsx";
import { TypeCard } from "./type-card.tsx";
import styles from "./steps.module.css";

const PAIRING_CHOICES = pairingOptions.map((pairing) => ({
  ...pairing,
  label: pairing.name,
  description: pairing.fontsLabel,
}));

const PAIRING_FONT_SHEETS = fontSheetsOf(
  pairingOptions.map((pairing) => ({
    "font-display": pairing.headingFont,
    "font-sans": pairing.bodyFont,
    "font-weight-heading": String(pairing.headingWeight),
  })),
);

type LookStepProps = {
  draft: Draft;
  setDraft: (change: Draft) => void;
  disabled: boolean;
};

export function Preview({
  sample,
  look,
  home,
  classes = styles,
}: {
  sample: string;
  look: Look;
  home?: DesignNotes["home"] | undefined;
  classes?: Readonly<Record<string, string>>;
}) {
  return (
    <span className={classes.preview} inert>
      <span className={classes.page}>
        <PageFrame
          title={text.sample.step.frame}
          html={pageInQuickDesign(sample, { look, home })}
        />
      </span>
    </span>
  );
}

// The styles size the page and its frame from the sample's own size, so it is written once.
const PAGE_SIZE: CSSProperties & Record<`--${string}`, string> = {
  "--page-width": String(STEP_SAMPLE_SIZE.width),
  "--page-height": String(STEP_SAMPLE_SIZE.height),
};

// The step sample is one fixed-size page. The frame is as wide as the step, so the page scales by
// the frame's width against its own.
function StepPreview({ draft, look }: { draft: Draft; look: Look }) {
  const frame = useRef<HTMLSpanElement>(null);
  const shown = useMemo(() => withoutHiddenBlur(look), [look]);
  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null) return undefined;
    const fit = () => {
      element.style.setProperty(
        "--fit",
        String(element.clientWidth / STEP_SAMPLE_SIZE.width),
      );
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(element);
    return () => {
      resize.disconnect();
    };
  }, []);
  return (
    <span ref={frame} className={styles.fitted} style={PAGE_SIZE}>
      <Preview sample={STEP_SAMPLE} look={shown} home={homeOf(draft)} />
    </span>
  );
}

/**
 * The preview's place before anything is picked, at the preview's size, so the first pick shows the
 * preview where it stands rather than pushing the cards down.
 */
function PreviewSpace({
  look,
  draft,
}: {
  look: Look | undefined;
  draft: Draft;
}) {
  if (look === undefined)
    return (
      <span
        className={styles.preview}
        style={PAGE_SIZE}
        data-empty=""
        aria-hidden="true"
      />
    );
  return <StepPreview draft={draft} look={look} />;
}

function recommendationOf(
  draft: Draft,
  element: Element,
): (Recommendation & { readonly label: string }) | undefined {
  const recommended = recommendedOn(element, {
    ...draft,
    sliders: guidedSlidersOf(draft),
  });
  if (recommended === undefined) return undefined;
  let reason = text.recommendedFor[element](recommended.design.name);
  if (recommended.source === "sliders") reason = text.recommendedBySliders;
  if (recommended.source === "app") reason = text.recommendedForApp;
  return {
    id: recommended.id,
    reason,
    label: text.recommended,
  };
}

export function ColorStep({ draft, setDraft, disabled }: LookStepProps) {
  // The host reads the draft afresh only when it changes, so the preview redraws only then.
  const look = useMemo(() => lookOf(draft), [draft]);
  const choices = paletteOptions(draft.palettes);
  const selected = isPicked(draft.palette) ? draft.palette : null;
  const hasSelection = choices.some((palette) => palette.id === selected);
  return (
    <ChoiceCards
      label={text.steps.color.label}
      options={choices}
      choice={selected}
      onChoose={(id) => setDraft({ palette: id })}
      disabled={disabled}
      size="small"
      row={text.row}
      recommended={recommendationOf(draft, "palette")}
      preview={
        <PreviewSpace look={hasSelection ? look : undefined} draft={draft} />
      }
    >
      {(palette, descriptionId) => (
        <ThemeCard
          name={palette.label}
          description={palette.description}
          swatches={palette.swatches}
          descriptionId={descriptionId}
        />
      )}
    </ChoiceCards>
  );
}

export function TypographyStep({ draft, setDraft, disabled }: LookStepProps) {
  const { pairing } = draft;
  const look = useMemo(() => lookOf(draft), [draft]);
  if (look === undefined) return null;
  const selected = isPicked(pairing) ? pairing : null;
  const hasSelection = PAIRING_CHOICES.some((item) => item.id === selected);
  const { label, specimen } = text.steps.typography;
  return (
    <>
      {PAIRING_FONT_SHEETS.map((href) => (
        <link key={href} rel="stylesheet" href={href} precedence="default" />
      ))}
      <ChoiceCards
        label={label}
        options={PAIRING_CHOICES}
        choice={selected}
        onChoose={(id) => setDraft({ pairing: id })}
        disabled={disabled}
        size="small"
        row={text.row}
        recommended={recommendationOf(draft, "pairing")}
        preview={
          <PreviewSpace look={hasSelection ? look : undefined} draft={draft} />
        }
      >
        {(item, descriptionId) => (
          <TypeCard
            name={item.name}
            fontsLabel={item.fontsLabel}
            headingFont={item.headingFont}
            bodyFont={item.bodyFont}
            headingWeight={item.headingWeight}
            specimen={specimen}
            fontsId={descriptionId}
          />
        )}
      </ChoiceCards>
    </>
  );
}
