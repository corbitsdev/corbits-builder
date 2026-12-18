import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { type } from "arktype";
import {
  NO_COMMENTS,
  withWriting,
  type Comment,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import reviewDefinition, { parseFeedback, text } from "./definition.ts";
import { Output } from "./schema.ts";
import MockupReview, {
  EnlargedHeader,
  ShotStage,
  feedbackMessage,
  reviewComposerConfig,
} from "./view.tsx";

const CHANGES: typeof Output.infer = {
  decision: "changes",
  version: 1,
  message: "Darker header",
};

const PIN_HOME: Comment = {
  id: "pin-1",
  target: ".shots/home.png",
  label: "home",
  at: { x: 0.42, y: 0.19 },
  text: "Darker header",
};

const PIN_DETAIL: Comment = {
  id: "pin-2",
  target: ".shots/items/detail.png",
  label: "items/detail",
  at: { x: 0.15, y: 0.7 },
  text: "Larger price",
};

function renderReview({
  shots,
  answer,
  version = 1,
  approval = { option: "opt-1" },
}: {
  shots?: string[];
  answer?: typeof Output.infer;
  version?: number;
  approval?: { option: string } | { unavailable: string };
}): string {
  return renderToStaticMarkup(
    <MockupReview
      prepared={{
        input: {},
        data: {},
        project: {},
        resources: {
          design: {
            files: {
              url: `http://127.0.0.1:8101/opt/${String(version)}/`,
              download: `http://127.0.0.1:8101/opt/${String(version)}.zip`,
              ...(shots === undefined ? {} : { shots }),
            },
            version,
            approval,
          },
        },
      }}
      draft={{}}
      setDraft={() => {}}
      submit={async () => true}
      submitting={false}
      answer={answer}
      fault={undefined}
    />,
  );
}

const wordsIn = (html: string) =>
  [...html.matchAll(/>([^<]+)</g)].map(([, words]) => words);

describe("designer review screen", () => {
  test("keeps multi-paragraph pin comments inside their pin with and without trailing words", () => {
    expect(feedbackMessage([PIN_HOME], "")).toBe(
      ".shots/home.png (42%, 19%): Darker header",
    );

    const multiParagraphPin: Comment = {
      ...PIN_HOME,
      text: "Line 1\n\nWelcome to the matrix!",
    };
    const expected = {
      target: ".shots/home.png",
      x: 42,
      y: 19,
      text: "Line 1\n\nWelcome to the matrix!",
    };
    expect(parseFeedback(feedbackMessage([multiParagraphPin], ""))).toEqual({
      pins: [expected],
      words: "",
    });
    expect(
      parseFeedback(
        feedbackMessage([multiParagraphPin, PIN_DETAIL], "Overall brighter"),
      ),
    ).toEqual({
      pins: [
        expected,
        {
          target: ".shots/items/detail.png",
          x: 15,
          y: 70,
          text: "Larger price",
        },
      ],
      words: "Overall brighter",
    });
    expect(parseFeedback("Darker header")).toEqual({
      pins: [],
      words: "Darker header",
    });
  });

  test("pinned changes stack pin thumbnails above notes and keep v1 screenshots after v2 arrives", () => {
    const answer: typeof Output.infer = {
      decision: "changes",
      version: 1,
      option: "opt-1",
      message: feedbackMessage([PIN_DETAIL], "And more motion"),
    };
    expect(Output(answer)).not.toBeInstanceOf(type.errors);
    expect(reviewDefinition.describe.says?.chose?.(answer)).toBeUndefined();

    const html = renderReview({ answer, version: 2 });
    expect(html).toContain(
      'src="http://127.0.0.1:8101/opt/1/.shots/items/detail.png"',
    );
    expect(html).toContain("--pin-x:15%");
    expect(html).toContain("--pin-y:70%");
    expect(html.indexOf("<img")).toBeLessThan(html.indexOf("Larger price"));
    expect(wordsIn(html)).toEqual([
      "Items — Detail",
      "Larger price",
      "And more motion",
    ]);
    expect(html).not.toContain(".shots/items/detail.png (");

    // Switching to another option omits thumbnails from the earlier option.
    const otherOption = renderReview({
      answer,
      version: 1,
      approval: { option: "opt-2" },
    });
    expect(otherOption).not.toContain("<img");
    expect(wordsIn(otherOption)).toContain("Larger price");
  });

  test("an approval names its option and a change its words, and only an approval approves or settles", () => {
    expect(
      Output({ decision: "approved", version: 1, option: "opt-1" }),
    ).not.toBeInstanceOf(type.errors);
    expect(Output(CHANGES)).not.toBeInstanceOf(type.errors);
    expect(Output({ ...CHANGES, message: "" })).toBeInstanceOf(type.errors);
    expect(Output({ decision: "approved", version: 1 })).toBeInstanceOf(
      type.errors,
    );
    expect(reviewDefinition.approves?.(CHANGES)).toEqual([]);
    expect(reviewDefinition.settles?.(CHANGES)).toBe(false);
    expect(reviewDefinition.describe.says?.chose?.(CHANGES)).toBe(
      "Darker header",
    );
  });

  test("renders the review grid when shots are present, the live page for legacy designs, and the words once answered", () => {
    const withShots = renderReview({
      shots: [".shots/home.png", ".shots/items/detail.png"],
    });
    expect(withShots).toContain('data-slot="review-grid"');
    expect(withShots).toContain(
      'src="http://127.0.0.1:8101/opt/1/.shots/home.png"',
    );

    const legacy = renderReview({});
    expect(legacy).not.toContain('data-slot="review-grid"');
    expect(legacy).toContain('data-slot="page-frame"');
    expect(legacy).not.toContain("<img");
    expect(legacy).not.toContain("</h2>");

    expect(renderReview({ answer: CHANGES })).toContain("Darker header");
  });

  test("the gallery groups states under their screen and names them in spoken words", () => {
    const html = renderReview({
      shots: [
        ".shots/contributor.png",
        ".shots/review.png",
        ".shots/contributor/link-off.png",
        ".shots/contributor/preview_error.png",
      ],
    });
    const sections = html.split("<section").slice(2);
    expect(sections.map(wordsIn)).toEqual([
      ["Contributor", "3 states", "Default", "Link off", "Preview error"],
      ["Review", "1 state", "Default"],
    ]);
    expect(html).not.toContain(text.back);

    const alike = renderReview({
      shots: [".shots/billing-page.png", ".shots/billing_page.png"],
    });
    expect(alike.split("<section").slice(2).map(wordsIn)).toEqual([
      ["Billing page", "1 state", "Default"],
      ["Billing page", "1 state", "Default"],
    ]);
  });

  test("a lone screenshot opens at once, named, with no gallery and no way back to one", () => {
    for (const [shot, name] of [
      [".shots/threads.png", "Threads"],
      [".shots/threads/default.png", "Threads"],
      [".shots/threads/settings-error.png", "Threads — Settings error"],
    ] as const) {
      const html = renderReview({ shots: [shot] });
      expect(html).toContain('data-slot="review-shot-stage"');
      expect(html).not.toContain('data-slot="review-grid"');
      expect(html).toContain(`>${name}</h2>`);
      expect(html).not.toContain(text.back);
    }
  });

  test("with a gallery, the enlarged header offers Back and names the picture but not a live page", () => {
    for (const [live, name] of [
      [false, "Threads — Settings error"],
      [true, text.title],
    ] as const) {
      const html = renderToStaticMarkup(
        <EnlargedHeader
          shot=".shots/threads/settings-error.png"
          live={live}
          onBack={() => {}}
        />,
      );
      expect(wordsIn(html)).toEqual([name]);
      expect(html).toContain(`aria-label="${text.back}"`);
    }
  });

  test("ShotStage wraps the enlarged route PNG in ScreenshotPins and renders numbered pins", () => {
    const state: Comments = {
      comments: [PIN_HOME, PIN_DETAIL],
      writing: null,
    };
    const html = renderToStaticMarkup(
      <ShotStage
        fileUrl="http://127.0.0.1:8101/opt/1/"
        picture=".shots/home.png"
        comments={state}
        submitting={false}
        onComment={() => {}}
        onError={() => {}}
      />,
    );
    // The stage shrinks to the picture, so it must hold the area that pins are placed by.
    expect(html).toMatch(
      /data-slot="review-shot-stage"><div data-slot="comment-layer"><div[^>]*data-slot="comment-area"[^>]*><img/,
    );
    expect(html).toContain('src="http://127.0.0.1:8101/opt/1/.shots/home.png"');
    expect(html).toContain(text.pin(1, "home"));
    expect(html).not.toContain(text.pin(2, "items/detail"));
    expect(html).toContain("left:42%");
    expect(html).toContain("top:19%");
  });

  test("composer bridge stays untouched with no comments and shows the saved ones as the comments chip", () => {
    const onShow = mock(() => {});
    const onClear = mock(() => {});
    const onSend = mock(() => true);
    expect(
      reviewComposerConfig({
        comments: NO_COMMENTS,
        submitting: false,
        onShow,
        onClear,
        onSend,
      }),
    ).toEqual({});

    const { text: words, ...pin } = PIN_DETAIL;
    const comments: Comments = {
      comments: [PIN_HOME],
      writing: { kind: "new", pin, words: `  ${words}  ` },
    };
    const pins = withWriting(comments);
    const config = reviewComposerConfig({
      comments,
      submitting: false,
      onShow,
      onClear,
      onSend,
    });
    expect(config.comments?.count).toBe(1);
    expect(config.send).toBe(onSend);
    config.comments?.onShow();
    config.comments?.onRemove();
    expect(onShow).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);

    expect(feedbackMessage(pins, "")).toBe(
      ".shots/home.png (42%, 19%): Darker header\n.shots/items/detail.png (15%, 70%): Larger price",
    );
    expect(feedbackMessage(pins, "  Tighten spacing  ")).toBe(
      ".shots/home.png (42%, 19%): Darker header\n.shots/items/detail.png (15%, 70%): Larger price\n\nTighten spacing",
    );
  });
});
