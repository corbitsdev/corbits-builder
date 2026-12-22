import { describe, expect, mock, test } from "bun:test";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "@corbits/react-ui";
import { type } from "arktype";
import {
  NO_COMMENTS,
  withWriting,
  type Comment,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import { PageLayersProvider } from "@corbits-builder/plugin-ui/page";
import type { FormFactor } from "@corbits-builder/schemas/artifact";
import reviewDefinition, { parseFeedback, text } from "./definition.ts";
import { Output, type ReviewDesign } from "./schema.ts";
import MockupReview, {
  approvalOfOne,
  changesFrom,
  EnlargedHeader,
  ShotStage,
  feedbackMessage,
  reviewComposerConfig,
} from "./view.tsx";

type ToolButton = {
  label: string | undefined;
  variant: string | undefined;
  pressed: boolean | undefined;
};

type ButtonElementProps = {
  "aria-label"?: string;
  "aria-pressed"?: boolean;
  asChild?: boolean;
  children?: ReactNode;
  variant?: string;
};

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

const wordsIn = (html: string) =>
  [...html.matchAll(/>([^<]+)</g)].map(([, words]) => words);

function toolButtonsIn(node: ReactNode): ToolButton[] {
  const buttons: ToolButton[] = [];
  const walk = (child: ReactNode) => {
    if (Array.isArray(child)) {
      for (const item of child) walk(item);
      return;
    }
    if (!isValidElement<ButtonElementProps>(child)) return;
    if (child.type === Button && child.props.asChild !== true) {
      buttons.push({
        label: child.props["aria-label"],
        variant: child.props.variant,
        pressed: child.props["aria-pressed"],
      });
    }
    walk(child.props.children);
  };
  walk(node);
  return buttons;
}

function renderReview({
  shots,
  formFactors,
  answer,
  version = 1,
  approval = { option: "opt-1" },
  onAside,
}: {
  shots?: string[];
  formFactors?: FormFactor[];
  answer?: typeof Output.infer;
  version?: number;
  approval?: { option: string } | { unavailable: string };
  onAside?: (node: ReactNode) => void;
}): string {
  const screen = (
    <MockupReview
      prepared={{
        input: {},
        data: {},
        project: {},
        resources: {
          designs: [],
          design: {
            files: {
              url: `http://127.0.0.1:8101/opt/${String(version)}/`,
              download: `http://127.0.0.1:8101/opt/${String(version)}.zip`,
              ...(shots === undefined ? {} : { shots }),
              ...(formFactors === undefined ? {} : { formFactors }),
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
    />
  );
  if (onAside === undefined) return renderToStaticMarkup(screen);
  return renderToStaticMarkup(
    <PageLayersProvider
      value={{
        render: (layer, node) => {
          if (layer === "aside") onAside(node);
          return node;
        },
        scroll: null,
        setGround: () => {},
      }}
    >
      {screen}
    </PageLayersProvider>,
  );
}

function renderWithToolbar(options: Parameters<typeof renderReview>[0]) {
  let aside: ReactNode = null;
  const html = renderReview({
    ...options,
    onAside: (node) => {
      aside = node;
    },
  });
  return { html, buttons: toolButtonsIn(aside) };
}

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

  test("renders the review grid with Download only when shots are present, the live page without Comment for legacy designs, and the words once answered", () => {
    const withShots = renderWithToolbar({
      shots: [".shots/home.png", ".shots/items/detail.png"],
    });
    expect(withShots.html).toContain('data-slot="review-grid"');
    expect(withShots.html).toContain(
      'src="http://127.0.0.1:8101/opt/1/.shots/home.png"',
    );
    expect(withShots.html).toContain(`aria-label="${text.download}"`);
    expect(withShots.html).not.toContain(text.commentOnlyAt("desktop"));
    expect(withShots.buttons).toEqual([]);

    const legacy = renderWithToolbar({});
    expect(legacy.html).not.toContain('data-slot="review-grid"');
    expect(legacy.html).toContain('data-slot="page-frame"');
    expect(legacy.html).not.toContain("<img");
    expect(legacy.html).not.toContain("</h2>");
    expect(legacy.html).not.toContain(text.commentOnlyAt("desktop"));
    expect(legacy.html).toContain(`aria-label="${text.download}"`);
    expect(legacy.buttons).toEqual([
      { label: text.trySize("desktop"), variant: "secondary", pressed: true },
      { label: text.trySize("phone"), variant: "ghost", pressed: false },
    ]);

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

  test("a lone screenshot opens live on desktop at its route with no gallery, no Back, and a Comment toggle", () => {
    for (const [shot, route] of [
      [".shots/threads.png", "#/threads"],
      [".shots/threads/default.png", "#/threads/default"],
      [".shots/threads/settings-error.png", "#/threads/settings-error"],
    ] as const) {
      const { html, buttons } = renderWithToolbar({ shots: [shot] });
      expect(html).toContain('data-slot="page-frame"');
      expect(html).toContain(`src="http://127.0.0.1:8101/opt/1/${route}"`);
      expect(html).not.toContain('data-slot="review-shot-stage"');
      expect(html).not.toContain('data-slot="review-grid"');
      expect(html).toContain(`>${text.title}</h2>`);
      expect(html).not.toContain(text.back);
      expect(html).not.toContain(text.commentOnlyAt("desktop"));
      expect(buttons).toEqual([
        { label: text.commentTitle, variant: "ghost", pressed: false },
        { label: text.trySize("desktop"), variant: "secondary", pressed: true },
        { label: text.trySize("phone"), variant: "ghost", pressed: false },
      ]);
    }
  });

  test("a watch design opens in its own rectangle with a Comment toggle and no sizes to pick, and a web design offers its two", () => {
    const watch = renderWithToolbar({
      shots: [".shots/home.png"],
      formFactors: [
        {
          is: "watch-app",
          sizes: [{ name: "watch", width: 198, height: 242 }],
        },
      ],
    });
    expect(watch.html).toContain("--design-width:198px;--design-height:242px");
    expect(watch.buttons).toEqual([
      { label: text.commentTitle, variant: "ghost", pressed: false },
    ]);

    const web = renderWithToolbar({
      shots: [".shots/home.png"],
      formFactors: [
        {
          is: "web-app",
          sizes: [
            { name: "desktop", width: 1280, height: 800 },
            { name: "phone", width: 390, height: 844 },
          ],
        },
      ],
    });
    expect(web.html).toContain("--design-width:1280px;--design-height:800px");
    expect(web.html).not.toContain('data-slot="review-grid"');
    expect(web.buttons).toEqual([
      { label: text.commentTitle, variant: "ghost", pressed: false },
      { label: text.trySize("desktop"), variant: "secondary", pressed: true },
      { label: text.trySize("phone"), variant: "ghost", pressed: false },
    ]);
  });

  test("the gallery gives a watch's pictures the proportions of its screen, and a design without a form factor the cards it always had", () => {
    const shots = [".shots/log.png", ".shots/today.png"];
    const watch = renderReview({
      shots,
      formFactors: [
        {
          is: "watch-app",
          sizes: [{ name: "watch", width: 198, height: 242 }],
        },
      ],
    });
    expect(watch).toContain("--design-width:198px;--design-height:242px");

    const web = renderReview({ shots });
    expect(web).toContain('data-slot="review-grid"');
    expect(web).not.toContain("data-sized");
    expect(web).not.toContain("--design-width");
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
      /data-slot="review-shot-stage"><div[^>]*data-slot="comment-area"[^>]*><img/,
    );
    expect(html).toContain('src="http://127.0.0.1:8101/opt/1/.shots/home.png"');
    expect(html).toContain(text.pin(1, "home"));
    expect(html).not.toContain(text.pin(2, "items/detail"));
    expect(html).toContain("left:42%");
    expect(html).toContain("top:19%");
  });

  test("composer bridge stays untouched with no comments, hints while commenting, and shows the saved ones as the comments chip", () => {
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
    expect(
      reviewComposerConfig({
        comments: NO_COMMENTS,
        submitting: false,
        commenting: true,
        onShow,
        onClear,
        onSend,
      }),
    ).toEqual({ placeholder: text.commentHint });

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

describe("a review of several designs", () => {
  const PHONE: ReviewDesign = {
    option: "a-phone",
    version: 2,
    title: "Workbench",
    formFactors: [{ is: "phone-app", platform: "ios" }],
  };
  const WATCH: ReviewDesign = {
    option: "a-watch",
    version: 1,
    title: "Workbench",
    formFactors: [{ is: "watch-app" }],
  };
  const served = ({ option, version }: ReviewDesign) => ({
    files: {
      url: `http://127.0.0.1:8101/${option}/`,
      download: `http://127.0.0.1:8101/${option}.zip`,
      shots: [".shots/home.png"],
    },
    version,
    approval: { option },
  });
  const [phone, watch] = [served(PHONE), served(WATCH)];
  const resources = { design: watch, designs: [phone, watch] };
  const render = (answer?: typeof Output.infer) =>
    renderToStaticMarkup(
      <MockupReview
        prepared={{
          input: { designs: [PHONE, WATCH] },
          data: {},
          project: {},
          resources,
        }}
        draft={{}}
        setDraft={() => {}}
        submit={async () => true}
        submitting={false}
        answer={answer}
        fault={undefined}
      />,
    );
  const pin = (option: ReviewDesign, words: string): Comment => ({
    ...PIN_HOME,
    id: option.option,
    target: `${option.option}@${String(option.version)}/${PIN_HOME.target}`,
    text: words,
  });

  test("draws each design under its form factor's name, with an Approve of its own", () => {
    const html = render();
    const words = wordsIn(html);
    expect(words).toContain("Phone app (iOS)");
    expect(words).toContain("Watch app");
    expect(html).toContain("a-phone/.shots/home.png");
    expect(html).toContain("a-watch/.shots/home.png");
    expect(html).toContain(text.approveOneNamed("Phone app (iOS)"));
    expect(html).toContain(text.approveOneNamed("Watch app"));
  });

  test("the room's Approve approves every design shown, and the one shown alone as before", () => {
    const offer = reviewDefinition.decision?.offer;
    expect(
      offer?.({
        input: { designs: [PHONE, WATCH] },
        data: {},
        resources,
        draft: {},
      }),
    ).toEqual({
      accept: {
        output: {
          decision: "approved",
          options: [
            { option: "a-phone", version: 2 },
            { option: "a-watch", version: 1 },
          ],
        },
      },
    });
    expect(
      offer?.({ input: { designs: [WATCH] }, data: {}, resources, draft: {} }),
    ).toEqual({
      accept: {
        output: { decision: "approved", version: 1, option: "a-watch" },
      },
    });
  });

  test("approving one sends the comments on the others as changes, each to its own design", () => {
    const comments: Comments = {
      comments: [pin(PHONE, "Darker"), pin(WATCH, "Bigger")],
      writing: null,
    };
    const bigger = {
      option: "a-watch",
      version: 1,
      message: ".shots/home.png (42%, 19%): Bigger",
    };
    expect(changesFrom([PHONE, WATCH], comments, "Calmer")).toEqual([
      {
        option: "a-phone",
        version: 2,
        message: ".shots/home.png (42%, 19%): Darker\n\nCalmer",
      },
      { ...bigger, message: `${bigger.message}\n\nCalmer` },
    ]);
    const answer = approvalOfOne(PHONE, [PHONE, WATCH], comments);
    expect(answer).toEqual({
      decision: "changes",
      options: [{ option: "a-phone", version: 2 }],
      changes: [bigger],
    });
    expect(Output(answer)).toEqual(answer);
    expect(approvalOfOne(PHONE, [PHONE, WATCH], NO_COMMENTS)).toEqual({
      decision: "approved",
      options: [{ option: "a-phone", version: 2 }],
    });
    const settled = render(answer);
    expect(settled).toContain(text.approvedSome(["Phone app (iOS)"]));
    expect(settled).toContain("Watch app");
    expect(settled).toContain("Bigger");
  });
});
