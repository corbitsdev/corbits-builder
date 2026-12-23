import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { PromptComments } from "@corbits-builder/plugin-ui/composer-bridge";
import { wording } from "../../../config.ts";
import { replyFault } from "../../../lib/human-fault.ts";
import type { BoxPorts } from "./box-ports.tsx";
import { composerTokens } from "./room-composer-parts.tsx";
import {
  RoomComposerView,
  type RoomComposerViewProps,
} from "./room-composer.view.tsx";

const baseComposer: RoomComposerViewProps = {
  text: "",
  onTextChange: () => {},
  onSend: () => {},
  placeholder: "Reply",
  inputRef: { current: null },
  busy: false,
  disabled: false,
  needsProvider: false,
  onEnableAi: () => {},
  attachments: {
    files: [],
    accept: null,
    fault: null,
    onAdd: () => {},
    onRemove: () => {},
  },
  sendFault: null,
  suggestedReplies: [],
  onReply: () => {},
  sendLabel: null,
  waiting: undefined,
  actionOnly: false,
  cardAsk: null,
  chat: null,
};

function composerRow(overrides: Partial<RoomComposerViewProps>) {
  const html = renderToStaticMarkup(
    <RoomComposerView {...baseComposer} {...overrides} />,
  );
  const actions = /<div data-slot="composer-actions"([^>]*)><\/div>/.exec(html);
  const submit = /<button[^>]*data-slot="prompt-input-submit"[^>]*>/.exec(html);
  expect(actions).not.toBeNull();
  expect(submit).not.toBeNull();
  return {
    hidden: /\bhidden(?:=""|(?=\s|$))/.test(actions?.[1] ?? ""),
    stops: submit?.[0].includes('data-status="streaming"'),
  };
}

const screenPorts = (label: string | null): BoxPorts => ({
  setActionsAt: () => {},
  toRow: () => null,
  placeholder: undefined,
  setPlaceholder: () => {},
  offer: { take: () => true, label },
  setOffer: () => {},
  ask: undefined,
  setAsk: () => {},
  panel: undefined,
  setPanel: () => {},
  tokens: [{ label: "1 pick", disabled: false, onRemove: () => {} }],
  setTokens: () => {},
  comments: undefined,
  setComments: () => {},
  screenSend: undefined,
  setScreenSend: () => {},
});

describe("the end of the composer's row", () => {
  test.each<
    [
      string,
      Partial<RoomComposerViewProps>,
      { hidden: boolean; stops: boolean },
    ]
  >([
    [
      "a message on its way while work runs leaves a card's buttons, with Stop behind them",
      { busy: true, working: true, onStop: () => {} },
      { hidden: false, stops: true },
    ],
    [
      "a screen's comments that name Send hide the card's buttons",
      { ports: screenPorts("Make changes") },
      { hidden: true, stops: false },
    ],
    [
      "a screen's pick that does not name Send leaves the card's buttons",
      { ports: screenPorts(null) },
      { hidden: false, stops: false },
    ],
  ])("%s", (_, overrides, row) => {
    expect(composerRow(overrides)).toEqual(row);
  });

  test("a missing provider leaves only the offer to enable AI", () => {
    const html = renderToStaticMarkup(
      <RoomComposerView {...baseComposer} needsProvider />,
    );
    expect(html).toContain(wording.action.enableAi);
    expect(html).not.toContain('data-slot="prompt-input-submit"');
  });
});

const ignore = () => undefined;

function portsWith(comments: PromptComments | undefined): BoxPorts {
  return {
    setActionsAt: ignore,
    toRow: () => null,
    placeholder: undefined,
    setPlaceholder: ignore,
    offer: undefined,
    setOffer: ignore,
    ask: undefined,
    setAsk: ignore,
    panel: undefined,
    setPanel: ignore,
    tokens: undefined,
    setTokens: ignore,
    comments,
    setComments: ignore,
    screenSend: undefined,
    setScreenSend: ignore,
  };
}

test("the box draws a panel for a screen's own controls only while the screen keeps some there", () => {
  const drawn = (panel: BoxPorts["panel"]) =>
    renderToStaticMarkup(
      <RoomComposerView
        {...baseComposer}
        ports={{ ...portsWith(undefined), panel }}
      />,
    );
  // The box only holds the element, which a server render never reads.
  const held = {} as HTMLElement;
  const html = drawn(held);
  expect(html).toContain('data-slot="screen-panel"');
  expect(html.indexOf('data-slot="screen-panel"')).toBeLessThan(
    html.indexOf('data-slot="prompt-input-submit"'),
  );
  expect(drawn(undefined)).not.toContain('data-slot="screen-panel"');
});

const NO_DRAFTS = {
  comments: 0,
  commentsSending: false,
  onShowComments: undefined,
  onRemoveComments: undefined,
  busy: false,
};

test("a screen's comments show as the comments chip", () => {
  const onRemove = mock(ignore);
  const [chip] = composerTokens({
    ...NO_DRAFTS,
    ports: portsWith({ count: 2, disabled: false, onShow: ignore, onRemove }),
  });
  expect(renderToStaticMarkup(chip?.view)).toContain(
    wording.promptBox.comments(2),
  );
  chip?.onRemove?.();
  expect(onRemove).toHaveBeenCalledTimes(1);
});

test("a document's comment drafts take the chip over a screen's comments", () => {
  const tokens = composerTokens({
    ...NO_DRAFTS,
    comments: 1,
    ports: portsWith({
      count: 3,
      disabled: false,
      onShow: ignore,
      onRemove: ignore,
    }),
  });
  expect(tokens).toHaveLength(1);
  expect(renderToStaticMarkup(tokens[0]?.view)).toContain(
    wording.promptBox.comments(1),
  );
});

test("a screen's comments cannot be removed while the box is busy", () => {
  const [chip] = composerTokens({
    ...NO_DRAFTS,
    busy: true,
    ports: portsWith({
      count: 2,
      disabled: false,
      onShow: ignore,
      onRemove: ignore,
    }),
  });
  expect(chip?.onRemove).toBeUndefined();
});
test("composer faults render with Fault alert semantics and link Settings only for settings-fixable codes", () => {
  const authFault = replyFault("openai 401", "unauthorized");
  const authHtml = renderToStaticMarkup(
    <RoomComposerView
      {...baseComposer}
      conversationFault={authFault}
      conversationFaultCode="unauthorized"
      onRetryConversation={ignore}
    />,
  );
  expect(authHtml).toContain('data-slot="fault"');
  expect(authHtml).toContain('role="alert"');
  expect(authHtml).toContain(wording.action.openSettings);
  expect(authHtml).toContain(wording.action.retry);
  expect(authHtml).not.toContain("data-tone=");

  const rateHtml = renderToStaticMarkup(
    <RoomComposerView
      {...baseComposer}
      conversationFault={replyFault("openai 429", "rate-limited")}
      conversationFaultCode="rate-limited"
      onRetryConversation={ignore}
    />,
  );
  expect(rateHtml).toContain('data-slot="fault"');
  expect(rateHtml).not.toContain(wording.action.openSettings);
  expect(rateHtml).toContain(wording.action.retry);
});
