import { describe, expect, mock, test } from "bun:test";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ComposerBridgeProvider,
  type ComposerBridge,
} from "@corbits-builder/plugin-ui/composer-bridge";
import { NO_COMMENTS } from "@corbits-builder/plugin-ui/comments";
import type { Advice } from "./advise.ts";
import { REMOVED, text } from "./definition.ts";
import type { Output } from "./schema.ts";
import DecideLayout, { layoutComposerConfig } from "./view.tsx";

type Answer = typeof Output.infer;
type Draft = Partial<Answer>;
type ActionButtonProps = {
  children?: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
};

const BOTH_ASKED: Advice = {
  navigation: { id: "sidebar", reason: "manySections" },
  records: { id: "table", reason: "compared" },
  unpickedNavigation: "sidebar",
};

const NAVIGATION_ONLY: Advice = {
  navigation: { id: "top-bar", reason: "fewSections" },
  records: null,
  unpickedNavigation: "top-bar",
};

function renderWithBridge({
  asked = BOTH_ASKED,
  draft = {},
  submitting = false,
}: {
  asked?: Advice;
  draft?: Draft;
  submitting?: boolean;
} = {}) {
  let currentDraft: Draft = draft;
  const submitted: Answer[] = [];
  const setOffer = mock(() => {});
  let capturedAction: ReactNode = undefined;
  let primaryCalls = 0;

  const bridge: ComposerBridge = {
    renderActions: null,
    renderPrimaryAction: (action) => {
      primaryCalls += 1;
      capturedAction = action;
      return action;
    },
    setPlaceholder: null,
    setOffer,
    setAsk: null,
    setTokens: null,
    setDecisionBlock: null,
  };

  const setDraft = mock((change: Draft | ((current: Draft) => Draft)) => {
    const patch = typeof change === "function" ? change(currentDraft) : change;
    currentDraft = { ...currentDraft, ...patch };
  });

  const submit = mock(async (answer: Answer) => {
    submitted.push(answer);
    return true;
  });

  const html = renderToStaticMarkup(
    <ComposerBridgeProvider value={bridge}>
      <DecideLayout
        prepared={{ input: {}, data: asked, project: {}, resources: {} }}
        draft={currentDraft}
        setDraft={setDraft}
        submit={submit}
        submitting={submitting}
        answer={undefined}
        fault={undefined}
      />
    </ComposerBridgeProvider>,
  );

  return {
    html,
    capturedAction,
    primaryCalls,
    setOffer,
    setDraft,
    submit,
    submitted,
    draft: () => currentDraft,
  };
}

function asButton(node: ReactNode): ReactElement<ActionButtonProps> {
  if (!isValidElement<ActionButtonProps>(node))
    throw new Error("Expected primary action button element");
  return node;
}

describe("DecideLayout primary action and composer behavior", () => {
  test("clicking the primary button advances navigation to records and submits the final Output", () => {
    const step1 = renderWithBridge();
    const nextButton = asButton(step1.capturedAction);
    expect(nextButton.props.children).toBe(text.next);
    expect(nextButton.props.disabled).toBe(false);

    nextButton.props.onClick?.();
    expect(step1.submit).not.toHaveBeenCalled();
    expect(step1.draft()).toEqual({ navigation: "sidebar", step: "records" });

    const step2 = renderWithBridge({ draft: step1.draft() });
    const confirmButton = asButton(step2.capturedAction);
    expect(confirmButton.props.children).toBe(text.confirm);
    expect(confirmButton.props.disabled).toBe(false);

    confirmButton.props.onClick?.();
    expect(step2.submit).toHaveBeenCalledTimes(1);
    expect(step2.submitted).toEqual([
      { navigation: "sidebar", records: "table" },
    ]);
  });

  test("single-step navigation submits directly on primary button click", () => {
    const view = renderWithBridge({ asked: NAVIGATION_ONLY });
    const confirmButton = asButton(view.capturedAction);
    expect(confirmButton.props.children).toBe(text.confirm);

    confirmButton.props.onClick?.();
    expect(view.submit).toHaveBeenCalledTimes(1);
    expect(view.submitted).toEqual([{ navigation: "top-bar" }]);
  });

  test("preserves pinned comments across steps when clicking the primary button", () => {
    const step1 = renderWithBridge({
      draft: {
        navigation: "sidebar",
        comments: {
          navigation: {
            comments: [
              {
                id: "c1",
                target: "sidebar",
                label: "Sidebar",
                at: { x: 0.5, y: 0.5 },
                text: "Keep nav compact",
              },
            ],
            writing: null,
          },
        },
      },
    });
    asButton(step1.capturedAction).props.onClick?.();
    expect(step1.submit).not.toHaveBeenCalled();

    const step2 = renderWithBridge({
      draft: {
        ...step1.draft(),
        records: "cards",
        comments: {
          ...step1.draft().comments,
          records: {
            comments: [
              {
                id: "c2",
                target: "cards",
                label: "Cards",
                at: { x: 0.2, y: 0.4 },
                text: "Larger spacing",
              },
            ],
            writing: null,
          },
        },
      },
    });
    asButton(step2.capturedAction).props.onClick?.();
    expect(step2.submitted).toEqual([
      {
        navigation: "sidebar",
        records: "cards",
        details: [
          text.commentLine("Sidebar", "Keep nav compact"),
          text.commentLine("Cards", "Larger spacing"),
        ].join("\n"),
      },
    ]);
  });

  test("omits primary action when pick is removed and disables it while submitting", () => {
    const removed = renderWithBridge({ draft: { navigation: REMOVED } });
    expect(removed.primaryCalls).toBe(1);
    expect(removed.capturedAction).toBeNull();

    const busy = renderWithBridge({ submitting: true });
    expect(asButton(busy.capturedAction).props.disabled).toBe(true);
  });

  test("does not register a composer send interceptor so typed questions go to chat instead of auto-submitting", () => {
    const onRemove = mock(() => {});
    const onComment = mock(() => {});
    const config = layoutComposerConfig({
      options: [
        {
          id: "sidebar",
          ...text.navigation.options.sidebar,
          diagram: null,
        },
      ],
      picked: "sidebar",
      comments: {
        comments: [
          {
            id: "c1",
            target: "sidebar",
            label: "Sidebar",
            at: { x: 0.5, y: 0.5 },
            text: "Note",
          },
        ],
        writing: null,
      },
      submitting: false,
      onRemove,
      onComment,
    });

    expect(config.send).toBeUndefined();
    expect(config.tokens?.map((token) => token.label)).toEqual([
      text.navigation.options.sidebar.title,
      text.comments(1),
    ]);
    config.tokens?.[0]?.onRemove();
    expect(onRemove).toHaveBeenCalledTimes(1);
    config.tokens?.[1]?.onRemove();
    expect(onComment).toHaveBeenCalledWith(NO_COMMENTS);

    const view = renderWithBridge();
    expect(view.setOffer).not.toHaveBeenCalled();
    expect(view.submit).not.toHaveBeenCalled();
  });

  test("renders primary button inline via ScreenActions when no composer bridge is mounted", () => {
    const html = renderToStaticMarkup(
      <DecideLayout
        prepared={{ input: {}, data: BOTH_ASKED, project: {}, resources: {} }}
        draft={{}}
        setDraft={() => {}}
        submit={async () => true}
        submitting={false}
        answer={undefined}
        fault={undefined}
      />,
    );
    expect(html).toContain('data-slot="screen-actions"');
    expect(html).toContain(`>${text.next}</button>`);
  });
});
