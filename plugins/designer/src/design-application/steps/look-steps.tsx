import { useMemo } from "react";
import { fontSheetsOf, type Look } from "@corbits-builder/schemas/theme-tokens";
import { ChoiceCards, type Recommendation } from "../../choice-cards.tsx";
import { text } from "../text.ts";
import { guidedSlidersOf, type Draft, homeOf, lookOf } from "../draft.ts";
import { STEP_SAMPLE } from "../look/sample-page.ts";
import { recommendedOn, type Element } from "../look/recommendation.ts";
import { isPicked } from "../schema.ts";
import styles from "./look-steps.module.css";
import {
  pairings,
  palettes,
  swatchesOf,
  typefacesOf,
  type Swatches,
} from "../look/palettes-and-pairings.ts";
import { Preview } from "../look/preview.tsx";

const PALETTE_CHOICES = palettes.map((palette) => ({
  id: palette.id,
  label: palette.name,
  name: palette.name,
  description: palette.description,
  swatches: swatchesOf(palette),
}));

const PAIRING_CHOICES = pairings.map((pairing) => {
  const { heading, body, names } = typefacesOf(pairing);
  return {
    id: pairing.id,
    label: pairing.name,
    name: pairing.name,
    description: names.join(" + "),
    headingFont: heading,
    bodyFont: body,
    headingWeight: pairing.headingWeight,
  };
});

const PAIRING_FONT_SHEETS = fontSheetsOf(
  PAIRING_CHOICES.map((pairing) => ({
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
    return <span className={styles.preview} data-empty="" aria-hidden="true" />;
  return (
    <Preview
      classes={styles}
      sample={STEP_SAMPLE}
      look={look}
      home={homeOf(draft)}
    />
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
        <PreviewSpace look={hasSelection ? look : undefined} draft={draft} />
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
        preview={
          <PreviewSpace look={hasSelection ? look : undefined} draft={draft} />
        }
      >
        {(item, descriptionId) => (
          <TypeCard
            name={item.name}
            fontsLabel={item.description}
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

type ThemeCardProps = {
  name: string;
  description: string;
  swatches: Swatches;
  descriptionId?: string | undefined;
};

/** Follows Hi-fi component 134:31. */
function ThemeCard({
  name,
  description,
  swatches,
  descriptionId,
}: ThemeCardProps) {
  return (
    <span className={styles.face} data-slot="theme-card">
      <span className={styles.swatches} aria-hidden="true">
        {swatches.map((hex, index) => (
          <span
            key={index}
            className={styles.swatch}
            style={{ backgroundColor: hex }}
          />
        ))}
      </span>
      <span className={styles.name}>{name}</span>
      <span id={descriptionId} className={styles.description}>
        {description}
      </span>
    </span>
  );
}

type TypeSpecimen = {
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
};

type TypeCardProps = {
  name: string;
  fontsLabel: string;
  headingFont: string;
  bodyFont: string;
  headingWeight: number;
  specimen: TypeSpecimen;
  fontsId?: string | undefined;
};

/** Follows Hi-fi component 134:32. */
function TypeCard({
  name,
  fontsLabel,
  headingFont,
  bodyFont,
  headingWeight,
  specimen,
  fontsId,
}: TypeCardProps) {
  return (
    <span className={styles.face} data-slot="type-card">
      <span className={styles.specimen} aria-hidden="true">
        <span
          className={styles.specimenTitle}
          style={{ fontFamily: headingFont, fontWeight: headingWeight }}
        >
          {specimen.title}
        </span>
        <span
          className={styles.specimenSubtitle}
          style={{ fontFamily: bodyFont }}
        >
          {specimen.subtitle}
        </span>
        <span className={styles.specimenBody} style={{ fontFamily: bodyFont }}>
          {specimen.body}
        </span>
      </span>
      <span className={styles.name}>{name}</span>
      <span id={fontsId} className={styles.description}>
        {fontsLabel}
      </span>
    </span>
  );
}
