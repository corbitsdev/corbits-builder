import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChoiceCards } from "./choice-cards.tsx";

const options = [
  { id: "quiet", label: "Quiet", description: "Only in charts" },
  { id: "glass", label: "Glass", description: "Blue for actions" },
];

function cards(recommended: { id: string; reason?: string }) {
  return renderToStaticMarkup(
    <ChoiceCards
      label="Palettes"
      options={options}
      choice="quiet"
      recommended={{ ...recommended, label: "Recommended" }}
    >
      {(option, descriptionId) => (
        <span id={descriptionId}>{option.description}</span>
      )}
    </ChoiceCards>,
  );
}

function idOf(html: string, text: string) {
  return html.match(new RegExp(`id="([^"]+)"[^>]*>(?:<[^>]+>)*${text}`))?.[1];
}

test("the recommendation sits under its own card and no other", () => {
  const html = cards({ id: "glass", reason: "Calm and cool." });
  expect(html.match(/data-slot="recommended-box"/g)).toHaveLength(1);
  expect(html).toMatch(
    /aria-label="Glass"[^>]*>.*?<\/button><div[^>]*data-slot="recommended-box"/,
  );
});

test("a card's radio is described by its card's line and, when recommended, the recommendation", () => {
  const html = cards({ id: "glass", reason: "Calm and cool." });
  const quiet = idOf(html, "Only in charts");
  const glass = idOf(html, "Blue for actions");
  const recommendation = idOf(html, "Recommended");
  expect(html).toContain(`aria-label="Quiet" aria-describedby="${quiet}"`);
  expect(html).toContain(
    `aria-label="Glass" aria-describedby="${glass} ${recommendation}"`,
  );
});
