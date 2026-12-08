import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  TypographyPicker,
  withPairing,
  type PreviewStyle,
  type TypographyOption,
} from "./typography.tsx";

const base: PreviewStyle = {
  background: "#faf6ef",
  nav: "#f1e9dd",
  card: "#ffffff",
  primary: "#aa5c3c",
  primaryForeground: "#ffffff",
  foreground: "#2e2925",
  mutedForeground: "#6f655c",
  border: "#ebe2d6",
  success: "#e3f0e5",
  successForeground: "#2c6a3b",
  warning: "#f8ead9",
  warningForeground: "#975220",
  fontHeading: "Fraunces, Georgia, serif",
  fontBody: "Inter, system-ui, sans-serif",
  fontWeightHeading: 600,
  lineHeightHeading: 1.15,
  lineHeightBody: 1.5,
  radiusSm: "6px",
  radiusMd: "10px",
  shadowCard: "none",
};

const technical: TypographyOption = {
  id: "technical",
  name: "Technical",
  fontsLabel: "Space Grotesk + IBM Plex",
  headingFont: '"Space Grotesk", system-ui, sans-serif',
  bodyFont: '"IBM Plex Sans", system-ui, sans-serif',
  headingWeight: 700,
  headingLineHeight: 1.1,
  bodyLineHeight: 1.6,
};

test("a pairing replaces the theme's fonts and keeps the rest of its look", () => {
  expect(withPairing(base, technical)).toEqual({
    ...base,
    fontHeading: technical.headingFont,
    fontBody: technical.bodyFont,
    fontWeightHeading: technical.headingWeight,
    lineHeightHeading: technical.headingLineHeight,
    lineHeightBody: technical.bodyLineHeight,
  });
});

test("a pairing without line heights keeps the theme's own", () => {
  const theme = withPairing(base, {
    ...technical,
    headingLineHeight: undefined,
    bodyLineHeight: undefined,
  });
  expect(theme.lineHeightHeading).toBe(base.lineHeightHeading);
  expect(theme.lineHeightBody).toBe(base.lineHeightBody);
});

test("each card is set in the specimen the words give", () => {
  const html = renderToStaticMarkup(
    <TypographyPicker
      words={{
        label: "Pairings",
        recommended: "Recommended",
        specimen: { title: "Crumb", subtitle: "Today", body: "Fresh bread." },
      }}
      pairings={[technical]}
      baseStyle={base}
      selectedPairingId={null}
    />,
  );
  expect(html).toContain('aria-label="Pairings"');
  expect(html).toContain(">Crumb</span>");
  expect(html).toContain(">Fresh bread.</span>");
});
