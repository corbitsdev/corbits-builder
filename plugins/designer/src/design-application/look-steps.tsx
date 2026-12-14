import { useMemo } from "react";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import type { DesignNotes, Look } from "@corbits-builder/schemas/theme-tokens";
import type { Recommendation } from "../choice-cards.tsx";
import { ColorThemePicker } from "./color-theme.tsx";
import { text } from "./definition.ts";
import { guidedSlidersOf, type Draft } from "./guided.ts";
import { STEP_SAMPLE } from "./look-sample.ts";
import { homeOf, lookOf, pairingOptions, paletteOptions } from "./looks.ts";
import { pageInQuickDesign } from "./page-look.ts";
import { recommendedOn, type Element } from "./palettes-and-pairings.ts";
import { isPicked } from "./schema.ts";
import { TypographyPicker } from "./typography.tsx";
import styles from "./steps.module.css";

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
          title={text.sample.step.mark}
          html={pageInQuickDesign(sample, { look, home })}
        />
      </span>
    </span>
  );
}

function recommendationOf(
  draft: Draft,
  element: Element,
): Recommendation | undefined {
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
  };
}

export function ColorStep({ draft, setDraft, disabled }: LookStepProps) {
  // The host reads the draft afresh only when it changes, so the preview redraws only then.
  const look = useMemo(() => lookOf(draft), [draft]);
  let selected: string | null = null;
  if (isPicked(draft.palette)) selected = draft.palette;
  return (
    <ColorThemePicker
      words={{
        label: text.steps.color.label,
        recommended: text.recommended,
        row: text.row,
      }}
      palettes={paletteOptions}
      recommended={recommendationOf(draft, "palette")}
      selectedPaletteId={selected}
      onSelectPalette={(id) => setDraft({ palette: id })}
      disabled={disabled}
      renderPreview={() =>
        look && (
          <Preview
            sample={STEP_SAMPLE}
            look={look}
            home={homeOf(draft)}
          />
        )
      }
    />
  );
}

export function TypographyStep({
  draft,
  setDraft,
  disabled,
}: LookStepProps) {
  const { pairing } = draft;
  const look = useMemo(() => lookOf(draft), [draft]);
  if (look === undefined) return null;
  let selected: string | null = null;
  if (isPicked(pairing)) selected = pairing;
  const { label, specimen } = text.steps.typography;
  return (
    <TypographyPicker
      words={{ label, recommended: text.recommended, row: text.row, specimen }}
      pairings={pairingOptions}
      recommended={recommendationOf(draft, "pairing")}
      selectedPairingId={selected}
      onSelectPairing={(id) => setDraft({ pairing: id })}
      disabled={disabled}
      renderPreview={() => (
        <Preview
          sample={STEP_SAMPLE}
          look={look}
          home={homeOf(draft)}
        />
      )}
    />
  );
}
