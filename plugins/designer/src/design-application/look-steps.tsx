import { useLayoutEffect, useMemo, useRef } from "react";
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
  LOOK_SAMPLE,
  LOOK_SAMPLE_SIZE,
  withoutHiddenBlur,
} from "./look-sample.ts";
import { homeOf, lookOf, pairingOptions, paletteOptions } from "./looks.ts";
import { pageInQuickDesign } from "./page-look.ts";
import { recommendedOn, type Element } from "./palettes-and-pairings.ts";
import { isPicked } from "./schema.ts";
import { ThemeCard } from "./theme-card.tsx";
import { TypeCard } from "./type-card.tsx";
import styles from "./steps.module.css";

const PALETTE_CHOICES = paletteOptions.map((palette) => ({
  ...palette,
  label: palette.name,
}));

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

/**
 * A look drawn on the sample page. The page is one set size, so it scales by the frame's width
 * against its own.
 */
export function Preview({
  look,
  home,
  classes = styles,
}: {
  look: Look;
  home?: DesignNotes["home"] | undefined;
  classes?: Readonly<Record<string, string>>;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const html = useMemo(
    () =>
      pageInQuickDesign(LOOK_SAMPLE, { look: withoutHiddenBlur(look), home }),
    [look, home],
  );
  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null) return undefined;
    const fit = () => {
      element.style.setProperty(
        "--fit",
        String(element.clientWidth / LOOK_SAMPLE_SIZE.width),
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
    <span ref={frame} className={classes.preview} inert>
      <span className={classes.page}>
        <PageFrame title={text.sample.frame} html={html} />
      </span>
    </span>
  );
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
  return {
    id: recommended.id,
    reason,
    label: text.recommended,
  };
}

export function ColorStep({ draft, setDraft, disabled }: LookStepProps) {
  // The host reads the draft afresh only when it changes, so the preview redraws only then.
  const look = useMemo(() => lookOf(draft), [draft]);
  const selected = isPicked(draft.palette) ? draft.palette : null;
  const hasSelection = PALETTE_CHOICES.some(
    (palette) => palette.id === selected,
  );
  return (
    <ChoiceCards
      label={text.steps.color.label}
      options={PALETTE_CHOICES}
      choice={selected}
      onChoose={(id) => setDraft({ palette: id })}
      disabled={disabled}
      size="small"
      row={text.row}
      recommended={recommendationOf(draft, "palette")}
      preview={
        hasSelection && look && <Preview look={look} home={homeOf(draft)} />
      }
    >
      {(palette, descriptionId) => (
        <ThemeCard
          name={palette.name}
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
        preview={hasSelection && <Preview look={look} home={homeOf(draft)} />}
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
