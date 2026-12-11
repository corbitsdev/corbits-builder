import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QuickPick } from "./quick-pick.tsx";

const designs = [
  { id: "corner-bakery", name: "Corner bakery", preview: null },
  { id: "clean-counter", name: "Clean counter", preview: null },
];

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

test("a control inside a card's preview is inert, so Tab passes the card in one stop", () => {
  const html = renderToStaticMarkup(
    <QuickPick
      words={{ label: "Quick designs" }}
      designs={[
        {
          id: "corner-bakery",
          name: "Corner bakery",
          preview: <a href="/menu">Menu</a>,
        },
      ]}
      selectedDesignId={null}
    />,
  );
  expect(html).toMatch(/<span[^>]* inert=""[^>]*><a href="\/menu">/);
});
