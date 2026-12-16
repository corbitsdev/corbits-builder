import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { type } from "arktype";
import {
  NO_COMMENTS,
  withWriting,
  type Comment,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import {
  ComposerBridgeProvider,
  type ComposerBridge,
} from "@corbits-builder/plugin-ui/composer-bridge";
import reviewDefinition, { text } from "./definition.ts";
import { Output } from "./schema.ts";
import MockupReview, {
  EnlargedHeader,
  ShotStage,
  feedbackMessage,
  reviewComposerConfig,
} from "./view.tsx";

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
  url = "http://127.0.0.1:8101/opt/1/",
  answer,
}: {
  shots?: string[];
  url?: string;
  answer?: typeof Output.infer;
}) {
  const setOffer = mock(() => {});
  const submit = mock(async () => true);
  const bridge: ComposerBridge = {
    renderActions: null,
    renderPrimaryAction: null,
    setPlaceholder: null,
    setOffer,
    setAsk: null,
    setTokens: null,
  };
  const html = renderToStaticMarkup(
    <ComposerBridgeProvider value={bridge}>
      <MockupReview
        prepared={{
          input: {},
          data: {},
          project: {},
          resources: {
            design: {
              files: {
                url,
                download: `${url.slice(0, -1)}.zip`,
                ...(shots === undefined ? {} : { shots }),
              },
              version: 1,
              approval: { option: "opt-1" },
            },
          },
        }}
        draft={{}}
        setDraft={() => {}}
        submit={submit}
        submitting={false}
        answer={answer}
        fault={undefined}
      />
    </ComposerBridgeProvider>,
  );
  return { html, setOffer, submit };
}

const wordsIn = (html: string) =>
  [...html.matchAll(/>([^<]+)</g)].map(([, words]) => words);

describe("designer review screen", () => {
  test("Output uses flat schema with narrow so partial drafts read cleanly and empty messages fail", () => {
    const partial = Output({ option: "opt-1" });
    if (!(partial instanceof type.errors))
      throw new Error("Expected ArkErrors for partial draft");
    expect(
      partial.every(
        (error) => error.code === "required" && error.path.length === 1,
      ),
    ).toBe(true);
    const partialWithComments = Output({
      comments: { comments: [PIN_HOME], writing: null },
    });
    if (!(partialWithComments instanceof type.errors))
      throw new Error("Expected ArkErrors for comments draft");
    expect(
      partialWithComments.every(
        (error) => error.code === "required" && error.path.length === 1,
      ),
    ).toBe(true);
    expect(
      Output({ decision: "approved", version: 1, option: "opt-1" }),
    ).not.toBeInstanceOf(type.errors);
    expect(
      Output({ decision: "changes", version: 1, message: "Darker header" }),
    ).not.toBeInstanceOf(type.errors);
    expect(
      Output({ decision: "changes", version: 1, message: "" }),
    ).toBeInstanceOf(type.errors);
    expect(Output({ decision: "approved", version: 1 })).toBeInstanceOf(
      type.errors,
    );
    expect(
      reviewDefinition.approves?.({
        decision: "changes",
        version: 1,
        message: "Darker header",
      }),
    ).toEqual([]);
    expect(
      reviewDefinition.settles?.({
        decision: "changes",
        version: 1,
        message: "Darker header",
      }),
    ).toBe(false);
    expect(
      reviewDefinition.describe.says?.chose?.({
        decision: "changes",
        version: 1,
        message: "Darker header",
      }),
    ).toBe("Darker header");
  });

  test("renders review grid when shots are present, falls back to PageFrame for legacy designs, and never hijacks composer send", () => {
    const withShots = renderReview({
      shots: [".shots/home.png", ".shots/items/detail.png"],
    });
    expect(withShots.html).toContain('data-slot="review-grid"');
    expect(withShots.html).toContain(
      'src="http://127.0.0.1:8101/opt/1/.shots/home.png"',
    );
    expect(withShots.setOffer).not.toHaveBeenCalled();
    expect(withShots.submit).not.toHaveBeenCalled();

    const legacy = renderReview({});
    expect(legacy.html).not.toContain('data-slot="review-grid"');
    expect(legacy.html).toContain('data-slot="page-frame"');
    expect(legacy.html).not.toContain("<img");
    expect(legacy.html).not.toContain("<header");
    expect(legacy.setOffer).not.toHaveBeenCalled();

    const changes = renderReview({
      answer: { decision: "changes", version: 1, message: "Darker header" },
    });
    expect(changes.html).toContain("Darker header");
  });

  test("the gallery groups states under their screen and names them in spoken words", () => {
    const { html } = renderReview({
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
    expect(html).not.toContain("·");
    expect(html).not.toContain("<header");

    const alike = renderReview({
      shots: [".shots/billing-page.png", ".shots/billing_page.png"],
    });
    expect(alike.html.split("<section").slice(2).map(wordsIn)).toEqual([
      ["Billing page", "1 state", "Default"],
      ["Billing page", "1 state", "Default"],
    ]);
  });

  test("a lone screenshot opens at once, named, with no gallery and no way back to one", () => {
    const { html } = renderReview({ shots: [".shots/threads.png"] });
    expect(html).toContain('data-slot="review-shot-stage"');
    expect(html).not.toContain('data-slot="review-grid"');
    expect(html).toContain(">Threads</h2>");
    expect(html).not.toContain(text.back);

    const state = renderReview({
      shots: [".shots/threads/settings-error.png"],
    });
    expect(state.html).toContain(">Threads — Settings error</h2>");
    const filedDefault = renderReview({
      shots: [".shots/threads/default.png"],
    });
    expect(filedDefault.html).toContain(">Threads</h2>");
  });

  test("the enlarged header names the picture but not a live page, and offers Back only with a gallery", () => {
    const shot = ".shots/threads/settings-error.png";
    const picture = renderToStaticMarkup(
      <EnlargedHeader shot={shot} live={false} onBack={() => {}} />,
    );
    expect(wordsIn(picture)).toEqual(["Threads — Settings error"]);
    expect(picture).toContain(`aria-label="${text.back}"`);

    const live = renderToStaticMarkup(
      <EnlargedHeader shot={shot} live onBack={() => {}} />,
    );
    expect(wordsIn(live)).toEqual([text.title]);
    expect(live).toContain(`aria-label="${text.back}"`);

    const alone = renderToStaticMarkup(
      <EnlargedHeader shot={shot} live={false} onBack={undefined} />,
    );
    expect(alone).not.toContain("<button");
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
    expect(html).toContain('data-slot="comment-layer"');
    expect(html).toContain('data-slot="comment-area"');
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

  test("composer bridge stays untouched at 0 pins and wires chip + formatted feedback when pins exist", () => {
    const onClear = mock(() => {});
    const onSend = mock(() => true);
    expect(
      reviewComposerConfig({
        pins: withWriting(NO_COMMENTS),
        submitting: false,
        onClear,
        onSend,
      }),
    ).toEqual({});

    const one = reviewComposerConfig({
      pins: [PIN_HOME],
      submitting: false,
      onClear,
      onSend,
    });
    expect(one.tokens?.map((token) => token.label)).toEqual(["1 comment"]);
    expect(one.send).toBe(onSend);
    one.tokens?.[0]?.onRemove();
    expect(onClear).toHaveBeenCalledTimes(1);

    const openBox: Comments = {
      comments: [PIN_HOME],
      writing: {
        kind: "new",
        pin: {
          id: PIN_DETAIL.id,
          target: PIN_DETAIL.target,
          label: PIN_DETAIL.label,
          at: PIN_DETAIL.at,
        },
        words: "  Larger price  ",
      },
    };
    const twoPins = withWriting(openBox);
    const two = reviewComposerConfig({
      pins: twoPins,
      submitting: false,
      onClear,
      onSend,
    });
    expect(two.tokens?.map((token) => token.label)).toEqual(["2 comments"]);
    expect(feedbackMessage(twoPins, "")).toBe(
      ".shots/home.png (42%, 19%): Darker header\n.shots/items/detail.png (15%, 70%): Larger price",
    );
    expect(feedbackMessage(twoPins, "  Tighten spacing  ")).toBe(
      ".shots/home.png (42%, 19%): Darker header\n.shots/items/detail.png (15%, 70%): Larger price\n\nTighten spacing",
    );
  });
});
