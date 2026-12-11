import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DeckSlides } from "./slides.tsx";

const THEME = {
  colors: {
    primary: "#0f172a",
    secondary: "#475569",
    accent: "#0284c7",
    background: "#ffffff",
    text: "#0f172a",
    muted: "#64748b",
  },
  fonts: {
    heading: "Inter",
    body: "Inter",
  },
};

test("free layout slide positions side-by-side cards by percentage coordinates", () => {
  const deck = {
    theme: THEME,
    slides: [
      {
        layout: "free",
        elements: [
          {
            type: "text",
            x: 64,
            y: 180,
            w: 320,
            h: 360,
            paragraphs: [{ runs: ["Card One"] }],
          },
          {
            type: "text",
            x: 480,
            y: 180,
            w: 320,
            h: 360,
            paragraphs: [{ runs: ["Card Two"] }],
          },
          {
            type: "group",
            opacity: 0.9,
            children: [
              {
                type: "shape",
                geometry: "roundRect",
                radius: 16,
                x: 896,
                y: 180,
                w: 320,
                h: 360,
                fill: "accent",
              },
              {
                type: "text",
                x: 896,
                y: 180,
                w: 320,
                h: 360,
                paragraphs: [{ runs: [{ text: "Card Three", size: 24 }] }],
              },
            ],
          },
        ],
      },
    ],
  };

  const html = renderToStaticMarkup(<DeckSlides deck={deck} />);

  expect(html).toContain('data-slot="free-canvas"');
  expect(html).toContain("left:5%;top:25%;width:25%;height:50%");
  expect(html).toContain("left:37.5%;top:25%;width:25%;height:50%");
  expect(html).toContain("left:70%;top:25%;width:25%;height:50%");
  expect(html).toContain("Card One");
  expect(html).toContain("Card Two");
  expect(html).toContain("Card Three");
  expect(html.match(/data-free-element="text"/g)).toHaveLength(3);
  expect(html.match(/data-free-element="shape"/g)).toHaveLength(1);
});
