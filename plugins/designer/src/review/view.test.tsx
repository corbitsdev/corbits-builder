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
import type { DesignFormFactor } from "@corbits-builder/schemas/artifact";
import reviewDefinition, { parseFeedback, text } from "./definition.ts";
import { Output } from "./schema.ts";
import { EnlargedHeader } from "./header.tsx";
import { ShotStage } from "./opened.tsx";
import MockupReview, {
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
  comments,
  onAside,
}: {
  shots?: string[];
  formFactors?: DesignFormFactor[];
  answer?: typeof Output.infer;
  version?: number;
  approval?: { option: string } | { unavailable: string };
  comments?: Comment[];
  onAside?: (node: ReactNode) => void;
}): string {
  const screen = (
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
              ...(formFactors === undefined ? {} : { formFactors }),
            },
            version,
            approval,
          },
        },
      }}
      draft={
        comments === undefined ? {} : { comments: { comments, writing: null } }
      }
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
      "Items, Detail",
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
    expect(withShots.html).not.toContain(text.commentDesktopOnly);
    expect(withShots.buttons).toEqual([]);

    const legacy = renderWithToolbar({});
    expect(legacy.html).not.toContain('data-slot="review-grid"');
    expect(legacy.html).toContain('data-slot="page-frame"');
    expect(legacy.html).not.toContain("<img");
    expect(legacy.html).not.toContain("</h2>");
    expect(legacy.html).not.toContain(text.commentDesktopOnly);
    expect(legacy.html).toContain(`aria-label="${text.download}"`);
    expect(legacy.buttons).toEqual([
      { label: text.desktop, variant: "secondary", pressed: true },
      { label: text.phone, variant: "ghost", pressed: false },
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
      expect(html).not.toContain(text.commentDesktopOnly);
      expect(buttons).toEqual([
        { label: text.commentTitle, variant: "ghost", pressed: false },
        { label: text.desktop, variant: "secondary", pressed: true },
        { label: text.phone, variant: "ghost", pressed: false },
      ]);
    }
  });

  test("with a gallery, the enlarged header offers Back and names the opened screen and its state, on its form factor", () => {
    const factor: DesignFormFactor = {
      key: "phone-app-ios",
      label: "Phone app, iOS",
      sizes: [{ name: "phone", width: 390, height: 844 }],
    };
    const [size] = factor.sizes;
    const headerOf = (shot: string, onDevice: boolean, live = false) =>
      renderToStaticMarkup(
        <EnlargedHeader
          shot={shot}
          live={live}
          onBack={() => {}}
          {...(onDevice &&
            size && { formFactors: [factor], device: { factor, size } })}
        />,
      );
    const web = headerOf(".shots/threads/settings-error.png", false);
    expect(wordsIn(web)).toEqual(["Threads, Settings error"]);
    expect(web).toContain(`aria-label="${text.back}"`);
    expect(wordsIn(headerOf(".shots/threads.png", false))).toEqual([
      "Threads, Default",
    ]);
    expect(
      wordsIn(headerOf(".shots/phone-app-ios__entry/friday.png", true)),
    ).toEqual(["Entry, Friday", "Phone app, iOS"]);
    // A live web page may have been clicked through to another screen.
    expect(wordsIn(headerOf(".shots/threads.png", false, true))).toEqual([
      text.title,
    ]);
    // A form factor opened without a picture has no screen to name.
    expect(wordsIn(headerOf("", true))).toEqual(["Phone app, iOS"]);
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

  test("form factors are switched between in one row over the screens, with the shown one's size", () => {
    const html = renderReview({
      shots: [".shots/phone-app-ios__today.png", ".shots/watch-app__today.png"],
      formFactors: [
        {
          key: "watch-app",
          label: "Watch app",
          sizes: [{ name: "watch", width: 198, height: 242 }],
        },
        {
          key: "phone-app-ios",
          label: "Phone app, iOS",
          sizes: [{ name: "phone", width: 390, height: 844 }],
        },
      ],
    });
    const switcher = html.slice(
      html.indexOf('data-slot="review-controls"'),
      html.indexOf(`<h3`),
    );
    expect(wordsIn(switcher)).toEqual([
      "Watch app",
      "Phone app, iOS",
      "198 by 242",
    ]);
  });

  test("a form factor is drawn on the device it names, one of the project's own on the device it is based on", () => {
    const drawn = (key: string, size = "phone", basedOn?: string) => {
      const html = renderReview({
        shots: [`.shots/${key}__today.png`, `.shots/${key}__history.png`],
        formFactors: [
          {
            key,
            label: "App",
            sizes: [{ name: size, width: 390, height: 844 }],
            ...(basedOn === undefined ? {} : { basedOn }),
          },
        ],
      });
      return [
        /data-device="(\w+)"/.exec(html)?.[1],
        /data-camera="(\w+)"/.exec(html)?.[1],
      ];
    };
    expect(drawn("phone-app-ios")).toEqual(["phone", "island"]);
    expect(drawn("phone-app-android")).toEqual(["phone", "hole"]);
    expect(drawn("watch-app", "watch")).toEqual(["watch", undefined]);
    expect(drawn("web-app", "desktop")).toEqual(["laptop", undefined]);
    expect(drawn("web-app", "phone")).toEqual(["phone", undefined]);
    expect(drawn("iphone-17-pro-ios", "pro", "phone-app")).toEqual([
      "phone",
      "island",
    ]);
    // A phone's own size does not make it one.
    expect(drawn("menu-bar-panel", "panel")).toEqual(["box", undefined]);
    // One that brings a frame stands in it: a page that runs nothing.
    const framed = renderReview({
      shots: [
        ".shots/menu-bar-panel__today.png",
        ".shots/menu-bar-panel__history.png",
      ],
      formFactors: [
        {
          key: "menu-bar-panel",
          label: "Menu bar panel",
          sizes: [{ name: "panel", width: 360, height: 480 }],
          frame: {
            html: "<p>Menu bar</p>",
            width: 524,
            height: 556,
            left: 150,
            top: 36,
          },
        },
      ],
    });
    expect(framed).toContain('data-device="frame"');
    expect(framed).toMatch(
      /<iframe[^>]* sandbox=""[^>]* srcDoc="[^"]*default-src &#x27;none&#x27;[^"]*Menu bar/,
    );
  });

  test("a design for form factors is reviewed one at a time, under names a person can read", () => {
    const formFactors: DesignFormFactor[] = [
      {
        key: "phone-app-ios",
        label: "Phone app, iOS",
        sizes: [{ name: "phone", width: 390, height: 844 }],
      },
      {
        key: "watch-app",
        label: "Watch app",
        sizes: [{ name: "watch", width: 198, height: 242 }],
      },
    ];
    const watchPause = ".shots/watch-app__today/paused.png";
    // Each comes first in turn, since the first is the one the review opens on.
    const [phone, watchFirst] = [formFactors, formFactors.toReversed()].map(
      (listed) => {
        const html = renderReview({
          shots: [".shots/phone-app-ios__today.png", watchPause],
          formFactors: listed,
        });
        const sections = html.split('data-slot="review-form-factor"').slice(1);
        expect(sections).toHaveLength(1);
        return sections[0]?.slice(sections[0].indexOf("<h3")) ?? "";
      },
    );
    expect(wordsIn(phone ?? "")).toEqual(["Today", "1 state", "Default"]);
    expect(wordsIn(watchFirst ?? "")).toEqual(["Today", "1 state", "Paused"]);
    expect(watchFirst).toContain(
      `src="http://127.0.0.1:8101/opt/1/${watchPause}"`,
    );

    // One opened alone is its own live page, laid out at its exact size on its device, not a web page's two widths.
    const watch = renderWithToolbar({
      shots: [watchPause],
      formFactors: formFactors.slice(1),
    });
    expect(watch.html).toContain("--page-width:198px;--page-height:242px");
    expect(watch.html).toContain('data-device="watch"');
    expect(watch.html).toContain(
      'src="http://127.0.0.1:8101/opt/1/form-factors/watch-app/index.html#/today/paused"',
    );
    expect(watch.buttons.map(({ label }) => label)).toEqual([
      text.commentTitle,
    ]);

    // A pin tells the designer which form factor it is on, and the person sees only its name.
    const message = feedbackMessage(
      [{ ...PIN_HOME, target: watchPause }],
      "",
      formFactors,
    );
    expect(message).toBe(
      `${watchPause} (42%, 19%) on Watch app (198x242, form-factors/watch-app/): Darker header`,
    );
    // It keeps that name after the project renames or drops the form factor.
    const settled = renderReview({
      answer: { ...CHANGES, option: "opt-1", message },
      formFactors: formFactors.slice(0, 1),
    });
    expect(wordsIn(settled)).toEqual([
      "Today, Paused on Watch app",
      "Darker header",
    ]);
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
