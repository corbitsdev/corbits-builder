import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { type } from "arktype";
import {
  NO_COMMENTS,
  withWriting,
  type Comment,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import reviewDefinition, { text } from "./definition.ts";
import { Output } from "./schema.ts";
import MockupReview, {
  EnlargedHeader,
  ShotStage,
  feedbackMessage,
  reviewComposerConfig,
  typedWords,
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
}: {
  shots?: string[];
  answer?: typeof Output.infer;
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
              url: "http://127.0.0.1:8101/opt/1/",
              download: "http://127.0.0.1:8101/opt/1.zip",
              ...(shots === undefined ? {} : { shots }),
            },
            version: 1,
            approval: { option: "opt-1" },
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
  test("changes sent with pins settle as each screen's thumbnail, its dot, clean name and words", () => {
    const answer: typeof Output.infer = {
      decision: "changes",
      version: 1,
      message: feedbackMessage([PIN_DETAIL], "And more motion"),
      comments: { comments: [PIN_DETAIL], writing: null },
    };
    expect(Output(answer)).not.toBeInstanceOf(type.errors);
    expect(typedWords(answer)).toBe("And more motion");
    const html = renderReview({ answer });
    expect(html).toContain(
      'src="http://127.0.0.1:8101/opt/1/.shots/items/detail.png"',
    );
    expect(html).toContain("--pin-x:15%");
    expect(html).toContain("--pin-y:70%");
    const words = wordsIn(html);
    expect(words).toContain("Items — Detail");
    expect(words).toContain("Larger price");
    expect(words).toContain("And more motion");
    expect(html).not.toContain(".shots/items/detail.png (");
    // A pin on another version keeps its words but draws no picture that would no longer match.
    // The host's one-line summary would show the model's lines, so the view draws these.
    expect(reviewDefinition.describe.says?.chose?.(answer)).toBeUndefined();
    expect(reviewDefinition.describe.says?.chose?.(CHANGES)).toBe(
      "Darker header",
    );
    const later = renderReview({ answer: { ...answer, version: 2 } });
    expect(later).not.toContain("<img");
    expect(later).not.toContain('data-slot="attachment"');
    expect(wordsIn(later)).toContain("Larger price");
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
