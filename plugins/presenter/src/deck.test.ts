import { expect, test } from "bun:test";
import type { Filed, StarterProject } from "@corbits-builder/plugin";
import plugin from "../plugin.ts";
import { deckHtml } from "./html.ts";
import { writePptx } from "./pptx.ts";
import { checkAssets, isSafeLinkUrl, validateDeck } from "./schema.ts";
import starter from "./start.ts";

const SAMPLE_DECK = {
  theme: {
    colors: {
      primary: "#6D28D9",
      secondary: "#0EA5E9",
      accent: "#F59E0B",
      background: "#FFFFFF",
      text: "#1B1B1F",
      muted: "#6B7280",
    },
    fonts: { heading: "Georgia", body: "Helvetica Neue" },
  },
  footer: { text: "Builder · Deck", slideNumbers: true },
  slides: [
    {
      layout: "title",
      title: "Quarter Review",
      subtitle: "Deterministic slides and exports",
    },
    {
      layout: "content",
      title: "Key results",
      body: [
        {
          type: "paragraph",
          text: [
            "Read the ",
            { text: "report", link: "https://example.com/q3" },
            " or jump ",
            { text: "back", link: 0 },
            ".",
          ],
        },
        {
          type: "list",
          ordered: true,
          items: ["Validate schema", "Check assets", "Render HTML and PPTX"],
        },
      ],
    },
  ],
};

test("isSafeLinkUrl accepts http, https, and mailto and rejects unsafe schemes", () => {
  expect(isSafeLinkUrl("https://example.com/a")).toBe(true);
  expect(isSafeLinkUrl("http://example.com")).toBe(true);
  expect(isSafeLinkUrl("mailto:team@example.com")).toBe(true);
  for (const bad of [
    "javascript:alert(1)",
    "data:text/html,<script>",
    "file:///etc/passwd",
    "mailto:",
    "not-a-url",
  ])
    expect(isSafeLinkUrl(bad)).toBe(false);
});

test("validateDeck accepts valid decks and reports field-level issues for invalid ones", () => {
  const ok = validateDeck(SAMPLE_DECK);
  expect(ok.ok).toBe(true);

  const badUrl = validateDeck({
    ...SAMPLE_DECK,
    slides: [
      {
        layout: "content",
        title: "Unsafe link",
        body: [
          {
            type: "paragraph",
            text: [{ text: "click", link: "javascript:alert(1)" }],
          },
        ],
      },
    ],
  });
  expect(badUrl.ok).toBe(false);

  const missingTitle = validateDeck({
    theme: SAMPLE_DECK.theme,
    slides: [{ layout: "content", body: [] }],
  });
  expect(missingTitle.ok).toBe(false);
});

test("checkAssets flags missing image assets and passes when bytes are supplied", () => {
  const validated = validateDeck({
    theme: SAMPLE_DECK.theme,
    slides: [
      {
        layout: "image",
        title: "Architecture",
        image: { path: "diagram.png" },
      },
    ],
  });
  if (!validated.ok) throw new Error("expected valid image deck");

  const missing = checkAssets(validated.deck, new Map());
  expect(missing.length).toBeGreaterThan(0);

  // Minimal 1x1 PNG header bytes (just enough to test non-empty PNG detection if checked, or real PNG).
  const png1x1 = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
    0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
    0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00,
    0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
  expect(
    checkAssets(validated.deck, new Map([["diagram.png", png1x1]])),
  ).toEqual([]);
});

test("deckHtml and writePptx render escaped HTML and a valid multi-slide PPTX", async () => {
  const validated = validateDeck({
    ...SAMPLE_DECK,
    slides: [
      {
        layout: "title",
        title: "Quarter <Review> & Plan",
        subtitle: "Deterministic slides",
      },
      SAMPLE_DECK.slides[1],
    ],
  });
  if (!validated.ok) throw new Error("expected valid deck");

  const html = deckHtml(validated.deck, new Map());
  expect(html).toContain("Quarter &#60;Review&#62; &#38; Plan");
  expect(html).not.toContain("<Review>");
  expect(html).toContain("https://example.com/q3");
  expect(html).toContain("#slide-1");

  const pptx = await writePptx(validated.deck, new Map());
  expect(pptx.byteLength).toBeGreaterThan(0);
  expect(Array.from(pptx.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
  const raw = new TextDecoder("latin1").decode(pptx);
  expect(raw).toContain("ppt/slides/slide1.xml");
  expect(raw).toContain("ppt/slides/slide2.xml");
});

test("presenter plugin requires filed:{kinds} and starter builds manifest or refuses missing kinds", async () => {
  expect(plugin.actions.present.requires).toEqual([["filed:{kinds}"]]);

  const briefVersion = {
    artifactId: "art-brief",
    version: 2,
    sha256: "a".repeat(64),
  };
  const filed: Filed = {
    versions: new Map([["problem_brief", briefVersion]]),
    approved: () => undefined,
    document: () => ({
      kind: "problem_brief",
      path: ".inputs/problem_brief.md",
      title: "Problem Brief",
    }),
    design: () => {
      throw new Error("unused");
    },
    startHere: () => undefined,
  };

  let capturedAssignment = "";
  const unused = () => {
    throw new Error("unused");
  };
  const project: StarterProject = {
    appStarters: new Map(),
    heldBack: unused,
    state: unused,
    values: unused,
    working: unused,
    startConcepts: unused,
    startTogether: unused,
    deploy: async (options) => {
      capturedAssignment = await options.assignment(filed);
      return { runId: "run-1" };
    },
  };

  const baseInput = {
    audience: "ceo",
    decisionNeeded: "Approve Q3 staffing",
    kinds: ["problem_brief"],
    tone: "Direct",
    length: "6 slides",
    instruction: "Make the executive case.",
  };

  const started = await starter.run(
    { workflow: "presenter" },
    baseInput,
    project,
    "",
  );
  expect(started.runs).toEqual([{ runId: "run-1" }]);
  expect(capturedAssignment).toContain("Approve Q3 staffing");
  expect(capturedAssignment).toContain(".inputs/problem_brief.md");
  expect(capturedAssignment).toContain('"audience": "ceo"');

  let refused: unknown;
  try {
    await starter.run(
      { workflow: "presenter" },
      { ...baseInput, kinds: ["problem_brief", "build_plan"] },
      project,
      "",
    );
  } catch (error) {
    refused = error;
  }
  expect(refused).toBeInstanceOf(Error);
  expect((refused as Error).message).toContain("build_plan_not_filed");
});

test("deckHtml escapes closing style tags inside embedded tokensCss", () => {
  const validated = validateDeck(SAMPLE_DECK);
  expect(validated.ok).toBe(true);
  if (!validated.ok) return;
  const maliciousCss =
    ":root{--a:1}</style><script>alert(1)</script></STYLE><img src=x>";
  const html = deckHtml(validated.deck, new Map(), maliciousCss);
  expect(html).not.toContain("</style><script>");
  expect(html).not.toContain("</STYLE>");
  expect(html).toContain("<\\/style><script>alert(1)</script><\\/style>");
});
