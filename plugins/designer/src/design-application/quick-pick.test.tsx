import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QuickPick, pressedDesign } from "./quick-pick.tsx";

const designs = [
  { id: "corner-bakery", name: "Corner bakery", preview: null },
  { id: "clean-counter", name: "Clean counter", preview: null },
];

test("pressing the chosen design lets it go, and pressing another chooses that", () => {
  expect(pressedDesign("corner-bakery", "corner-bakery")).toBeNull();
  expect(pressedDesign("corner-bakery", "clean-counter")).toBe("clean-counter");
  expect(pressedDesign(null, "clean-counter")).toBe("clean-counter");
});

test("a design that is none of those offered leaves every card unchecked", () => {
  const html = renderToStaticMarkup(
    <QuickPick
      words={{ label: "Quick designs" }}
      designs={designs}
      selectedDesignId="gone"
    />,
  );
  expect(html).toContain('aria-label="Quick designs"');
  expect(html).not.toContain('aria-checked="true"');
});
