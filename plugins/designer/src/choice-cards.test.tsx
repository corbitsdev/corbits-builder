import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChoiceCards } from "./choice-cards.tsx";

const options = [
  { id: "linen", label: "Linen", description: "Warm neutrals" },
  { id: "harbour", label: "Harbour", description: "Cool grays" },
];

function cards(recommended: { id: string; reason?: string }) {
  return renderToStaticMarkup(
    <ChoiceCards
      label="Palettes"
      options={options}
      choice="linen"
      recommended={{ ...recommended, label: "Recommended" }}
    >
      {(option, descriptionId) => (
        <span id={descriptionId}>{option.description}</span>
      )}
    </ChoiceCards>,
  );
}

/** The id of the element whose text is the given text. */
function idOf(html: string, text: string) {
  return html.match(new RegExp(`id="([^"]+)"[^>]*>(?:<[^>]+>)*${text}`))?.[1];
}

test("the recommendation sits under its own card and no other", () => {
  const html = cards({ id: "harbour", reason: "Calm and cool." });
  expect(html.match(/data-slot="recommended-box"/g)).toHaveLength(1);
  expect(html).toMatch(
    /aria-label="Harbour"[^>]*>.*?<\/button><div[^>]*data-slot="recommended-box"/,
  );
});

test("a card's radio is described by its card's line and, when recommended, the recommendation", () => {
  const html = cards({ id: "harbour", reason: "Calm and cool." });
  const linen = idOf(html, "Warm neutrals");
  const harbour = idOf(html, "Cool grays");
  const recommendation = idOf(html, "Recommended");
  expect(html).toContain(`aria-label="Linen" aria-describedby="${linen}"`);
  expect(html).toContain(
    `aria-label="Harbour" aria-describedby="${harbour} ${recommendation}"`,
  );
});

test("a recommendation without a reason still shows its badge", () => {
  const html = cards({ id: "harbour" });
  expect(html).toContain(">Recommended</span>");
});
