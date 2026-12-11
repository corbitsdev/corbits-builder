import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ScreenActionBuilder } from "@corbits-builder/plugin";
import designer from "@plugins/designer/package.json";
import { startingValue } from "@plugins/designer/src/aesthetic/schema.ts";
import { AXES } from "@plugins/designer/src/aesthetic/traits.ts";
import designApplication from "@plugins/designer/src/design-application/definition.ts";
import { pathChange } from "@plugins/designer/src/design-application/guided.ts";
import { quickDesigns } from "@plugins/designer/src/design-application/quick-designs.ts";
import type DesignApplication from "@plugins/designer/src/design-application/view.tsx";
import { Output } from "@plugins/designer/src/pick-colours/schema.ts";
import review from "@plugins/designer/src/review/definition.ts";
import { Output as ReviewOutput } from "@plugins/designer/src/review/schema.ts";
import type ReviewView from "@plugins/designer/src/review/view.tsx";
import {
  applyPinEvents,
  EMPTY_LAYOUT,
  saved,
} from "@plugins/designer/src/review/view.tsx";
import { draftOf, screenHost } from "./screen-question.tsx";
import { storySupplies } from "./screen-story.tsx";

type ViewProps = Parameters<typeof DesignApplication>[0];

const originalStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  "sessionStorage",
);
const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    },
  });
});
afterEach(() => {
  if (originalStorage)
    Object.defineProperty(globalThis, "sessionStorage", originalStorage);
  else Reflect.deleteProperty(globalThis, "sessionStorage");
});

describe("an open screen's unfinished answer", () => {
  const builder = ScreenActionBuilder.assert(
    designer.builder.actions["design-application"],
  );
  const projectValues = { read: async () => ({}) };
  const drawn: ViewProps[] = [];
  const Probe = (props: ViewProps) => {
    drawn.push(props);
    return null;
  };
  const hosts = new Map<string, ReturnType<typeof screenHost>>();

  /** The screen as the room draws it for one question, once the project's read has come back. */
  async function opened(project: string, handle: string, signalName: string) {
    let Host = hosts.get(handle);
    if (Host === undefined) {
      Host = screenHost(handle, builder, {
        screen: designApplication,
        view: Probe,
        data: undefined,
      });
      hosts.set(handle, Host);
    }
    const props = {
      signalName,
      input: {},
      output: undefined,
      projectValues,
      disabled: false,
      onAnswer: async () => true,
      host: { ...storySupplies, project },
    };
    drawn.length = 0;
    renderToStaticMarkup(<Host {...props} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    renderToStaticMarkup(<Host {...props} />);
    const view = drawn.at(-1);
    if (view === undefined) throw new Error(`${signalName} did not draw`);
    return view;
  }

  const unfinished = {
    ...pathChange("guided"),
    step: "scorecard" as const,
    sliders: { values: { ...startingValue(AXES), [AXES[0]!.id]: 4 } },
  };

  test("is the same when the action opens again under a new question", async () => {
    (
      await opened("project-1", "designer design-application", "call-1")
    ).setDraft(unfinished);
    // Typed words answer the first question through the room, which leaves the draft alone.
    expect(
      (await opened("project-1", "designer design-application", "call-2"))
        .draft,
    ).toEqual(unfinished);
    expect(
      (await opened("project-2", "designer design-application", "call-3"))
        .draft,
    ).toEqual({});
    expect(
      (await opened("project-1", "designer other-screen", "call-4")).draft,
    ).toEqual({});
  });

  test("is gone once the screen is answered", async () => {
    const first = await opened(
      "project-1",
      "designer design-application",
      "call-1",
    );
    first.setDraft(unfinished);
    await first.submit({ path: "quick", design: quickDesigns[0]!.id });
    expect(
      (await opened("project-1", "designer design-application", "call-2"))
        .draft,
    ).toEqual({});
  });

  test("does not carry unsent review drafts across design versions", async () => {
    const reviewBuilder = ScreenActionBuilder.assert(
      designer.builder.actions.review,
    );
    const drawnReview: Parameters<typeof ReviewView>[0][] = [];
    const ReviewHost = screenHost("designer review", reviewBuilder, {
      screen: review,
      view: (props) => {
        drawnReview.push(props);
        return null;
      },
      data: undefined,
    });
    const openReview = async (signalName: string, version: number) => {
      const props = {
        signalName,
        input: {},
        output: undefined,
        projectValues,
        disabled: false,
        onAnswer: async () => true,
        host: {
          ...storySupplies,
          project: "project-1",
          design: {
            files: {},
            version,
            approval: { option: `design-option-${String(version)}` },
          },
        },
      };
      drawnReview.length = 0;
      renderToStaticMarkup(<ReviewHost {...props} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
      renderToStaticMarkup(<ReviewHost {...props} />);
      const view = drawnReview.at(-1);
      if (view === undefined) throw new Error(`${signalName} did not draw`);
      return view;
    };

    const box: [number, number, number, number] = [0, 0, 100, 30];
    const reviewDraft: Partial<typeof ReviewOutput.infer> = {
      comments: [
        { at: { page: "index.html", tag: "h1", box }, text: "Tighter heading" },
      ],
    };
    (await openReview("review-1", 1)).setDraft(reviewDraft);
    expect((await openReview("review-2", 1)).draft).toEqual(reviewDraft);
    expect((await openReview("review-3", 2)).draft).toEqual({});
  });
});

describe("a screen's stored draft", () => {
  const read = draftOf(Output);

  test("keeps a draft with fields still to choose, and a whole answer", () => {
    expect(read({ primary: "#1d4ed8" })).toEqual({ primary: "#1d4ed8" });
    expect(read({})).toEqual({});
    expect(read({ primary: "#1d4ed8", background: "#ffffff" })).toEqual({
      primary: "#1d4ed8",
      background: "#ffffff",
    });
  });

  test("keeps unfinished text rather than silently restoring the previous color", () => {
    expect(read({ primary: "#12" })).toEqual({ primary: "#12" });
    expect(read({ primary: "" })).toEqual({ primary: "" });
  });

  test("drops drafts with the wrong shape", () => {
    expect(read({ primary: "#1d4ed8", shade: "dark" })).toBeUndefined();
    expect(read(["#1d4ed8"])).toBeUndefined();
    expect(read("#1d4ed8")).toBeUndefined();
  });
});

describe("a mockup review's stored draft", () => {
  const read = draftOf(ReviewOutput);
  const at = { page: "index.html", tag: "a", box: [0, 0, 80, 20] } satisfies {
    page: string;
    tag: string;
    box: [number, number, number, number];
  };

  test("keeps every comment when one was pasted past the cap", () => {
    const { comments } = applyPinEvents(
      [{ at, text: "Bigger" }],
      EMPTY_LAYOUT,
      [
        {
          kind: "place",
          pin: { id: "a", at, spot: { spot: [0.5, 0.5] } },
        },
        ...saved("a", "Much bigger. ".repeat(100)),
      ],
    );
    expect(read({ comments })?.comments).toHaveLength(2);
  });
});
