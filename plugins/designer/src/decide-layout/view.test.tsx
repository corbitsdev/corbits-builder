import { type } from "arktype";
import { describe, expect, mock, test } from "bun:test";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ComposerBridgeProvider,
  type ComposerBridge,
} from "@corbits-builder/plugin-ui/composer-bridge";
import { ComposerWords } from "@corbits-builder/plugin-ui/screen-actions";
import type { Advice } from "./advise.ts";
import { pickedOn, REMOVED, sendOn, text } from "./definition.ts";
import { Output } from "./schema.ts";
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
  words,
}: {
  asked?: Advice;
  draft?: Draft;
  submitting?: boolean;
  words?: string;
} = {}) {
  let currentDraft: Draft = draft;
  const submitted: Answer[] = [];
  let capturedAction: ReactNode = undefined;
  let primaryCalls = 0;

  const bridge: ComposerBridge = {
    renderActions: null,
    renderPanel: null,
    renderPrimaryAction: (action) => {
      primaryCalls += 1;
      capturedAction = action;
      return action;
    },
    setPlaceholder: null,
    setOffer: null,
    setAsk: null,
    setTokens: null,
    setComments: null,
  };

  const setDraft = mock((change: Draft | ((current: Draft) => Draft)) => {
    const patch = typeof change === "function" ? change(currentDraft) : change;
    currentDraft = { ...currentDraft, ...patch };
  });

  const submit = mock(async (answer: Answer) => {
    submitted.push(answer);
    return true;
  });

  const composerWords =
    words === undefined
      ? null
      : { typed: words, attached: false, clear: () => {} };

  const html = renderToStaticMarkup(
    <ComposerBridgeProvider value={bridge}>
      <ComposerWords value={composerWords}>
        <DecideLayout
          prepared={{ input: {}, data: asked, project: {}, resources: {} }}
          draft={currentDraft}
          setDraft={setDraft}
          submit={submit}
          submitting={submitting}
          answer={undefined}
          fault={undefined}
        />
      </ComposerWords>
    </ComposerBridgeProvider>,
  );

  return {
    html,
    capturedAction,
    primaryCalls,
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

  test("a draft saved when diagrams took comments sends them once, unless the pick changes", () => {
    const draft: Draft = {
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
    };
    expect(Output(draft)).not.toBeInstanceOf(type.errors);

    const sent = (saved: Draft) => {
      const step1 = renderWithBridge({ draft: saved });
      asButton(step1.capturedAction).props.onClick?.();
      const step2 = renderWithBridge({ draft: step1.draft() });
      asButton(step2.capturedAction).props.onClick?.();
      return step2.submitted;
    };
    expect(sent(draft)).toEqual([
      {
        navigation: "sidebar",
        records: "table",
        details: text.commentLine("Sidebar", "Keep nav compact"),
      },
    ]);
    expect(
      sent({ ...draft, ...pickedOn(draft, { navigation: "top-bar" }) }),
    ).toEqual([{ navigation: "top-bar", records: "table" }]);
  });

  test("omits primary action when pick is removed and disables it while submitting", () => {
    const removed = renderWithBridge({ draft: { navigation: REMOVED } });
    expect(removed.primaryCalls).toBe(1);
    expect(removed.capturedAction).toBeNull();

    const busy = renderWithBridge({ submitting: true });
    expect(asButton(busy.capturedAction).props.disabled).toBe(true);
  });

  test("typed questions go to chat instead of auto-submitting, and attached files go with the pick", () => {
    const onRemove = mock(() => {});
    const onSend = mock((_pick: string, _words: string) => true);
    const asked = {
      options: [
        {
          id: "sidebar",
          ...text.navigation.options.sidebar,
          diagram: null,
        },
      ],
      picked: "sidebar",
      submitting: false,
      onRemove,
      onSend,
    };
    const config = layoutComposerConfig({ ...asked, attached: false });

    expect(config.send).toBeUndefined();
    void layoutComposerConfig({ ...asked, attached: true }).send?.("", true);
    expect(onSend).toHaveBeenCalledWith("sidebar", "");
    expect(config.tokens?.map((token) => token.label)).toEqual([
      text.navigation.options.sidebar.title,
    ]);
    config.tokens?.[0]?.onRemove();
    expect(onRemove).toHaveBeenCalledTimes(1);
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

  test("preserves saved step notes across Back and Next with an empty composer unless the pick changes", () => {
    const typing = renderWithBridge({ words: "Keep nav narrow" });
    expect(typing.primaryCalls).toBe(0);
    expect(typing.html).toContain('data-slot="screen-actions"');
    expect(typing.html).toContain(`>${text.next}</button>`);

    const step1 = sendOn(
      BOTH_ASKED,
      {},
      { navigation: "sidebar" },
      "Keep nav narrow",
    );
    if (!("draft" in step1)) throw new Error("Expected draft after navigation");
    expect(step1.draft).toEqual({
      navigation: "sidebar",
      notes: { navigation: "Keep nav narrow" },
      step: "records",
    });

    const backDraft: Draft = { ...step1.draft, step: "navigation" };
    const backStep = renderWithBridge({ draft: backDraft, words: "" });
    asButton(backStep.capturedAction).props.onClick?.();
    expect(backStep.submit).not.toHaveBeenCalled();
    expect(backStep.draft()).toEqual({
      navigation: "sidebar",
      notes: { navigation: "Keep nav narrow" },
      step: "records",
    });

    const confirmStep = renderWithBridge({
      draft: backStep.draft(),
      words: "",
    });
    asButton(confirmStep.capturedAction).props.onClick?.();
    expect(confirmStep.submitted).toEqual([
      {
        navigation: "sidebar",
        records: "table",
        details: "Keep nav narrow",
      },
    ]);

    const changedPick = {
      ...backDraft,
      ...pickedOn(backDraft, { navigation: "top-bar" }),
    };
    const afterPickChange = renderWithBridge({ draft: changedPick, words: "" });
    asButton(afterPickChange.capturedAction).props.onClick?.();
    expect(afterPickChange.draft()).toEqual({
      navigation: "top-bar",
      notes: {},
      step: "records",
    });
  });
});
