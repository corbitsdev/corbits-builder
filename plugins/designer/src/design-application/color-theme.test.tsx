import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ColorThemePicker } from "./color-theme.tsx";

const words = { label: "Colour themes", recommended: "Recommended" };

const palettes = [
  {
    id: "linen",
    name: "Linen",
    description: "Warm neutrals, terracotta",
    swatches: ["#faf6ef", "#f1e9dd", "#aa5c3c", "#2e2925"],
  },
  {
    id: "harbour",
    name: "Harbour",
    description: "Cool greys, deep blue",
    swatches: ["#f5f7f9", "#e7edf1", "#2a6788", "#1c2731"],
  },
] as const;

const preview = (palette: { id: string }) => (
  <output data-previewing={palette.id} />
);

test("with no palette chosen, none is checked and none is previewed", () => {
  const html = renderToStaticMarkup(
    <ColorThemePicker
      words={words}
      palettes={palettes}
      selectedPaletteId={null}
      recommended={{ id: "linen", reason: "Warm, like the shop." }}
      renderPreview={preview}
    />,
  );
  expect(html).not.toContain('aria-checked="true"');
  expect(html).not.toContain("data-previewing");
});

test("the chosen palette is checked and previewed", () => {
  const html = renderToStaticMarkup(
    <ColorThemePicker
      words={words}
      palettes={palettes}
      selectedPaletteId="harbour"
      renderPreview={preview}
    />,
  );
  expect(html).toMatch(/aria-label="Harbour"[^>]*aria-checked="true"/);
  expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
  expect(html).toContain('data-previewing="harbour"');
});

test("the palettes and their badge are named by the words given", () => {
  const html = renderToStaticMarkup(
    <ColorThemePicker
      words={{ label: "Palettes", recommended: "Suggested" }}
      palettes={palettes}
      selectedPaletteId={null}
      recommended={{ id: "linen" }}
    />,
  );
  expect(html).toContain('aria-label="Palettes"');
  expect(html).toContain(">Suggested</span>");
});
