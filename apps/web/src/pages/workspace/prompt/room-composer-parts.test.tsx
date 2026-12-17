import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { PromptComments } from "@corbits-builder/plugin-ui/composer-bridge";
import { wording } from "../../../config.ts";
import type { BoxPorts } from "./box-ports.tsx";
import { composerTokens } from "./room-composer-parts.tsx";
import {
  RoomComposerView,
  useComposerSubmission,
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
    tokens: undefined,
    setTokens: ignore,
    comments,
    setComments: ignore,
    screenSend: undefined,
    setScreenSend: ignore,
  };
}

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

function captureSubmission(
  overrides: Partial<RoomComposerViewProps>,
  ports: BoxPorts,
): ReturnType<typeof useComposerSubmission> {
  let captured: ReturnType<typeof useComposerSubmission> | undefined;
  function Probe() {
    captured = useComposerSubmission({ ...baseComposer, ...overrides }, ports);
    return null;
  }
  renderToStaticMarkup(<Probe />);
  if (captured === undefined) throw new Error("Expected composer submission");
  return captured;
}

describe("sendScreenAnswer", () => {
  test("passes typed notes to a ready screen offer and never sends a chat message", () => {
    const onSend = mock(() => {});
    const onTextChange = mock((_next: string) => {});
    const take = mock((_words: string) => true);
    const ports: BoxPorts = {
      ...screenPorts(null),
      offer: { take, label: null },
    };

    const sub = captureSubmission(
      { text: "  warm editorial  ", onSend, onTextChange },
      ports,
    );
    sub.sendScreenAnswer();

    expect(take).toHaveBeenCalledTimes(1);
    expect(take).toHaveBeenCalledWith("warm editorial");
    expect(onTextChange).toHaveBeenCalledWith("");
    expect(onSend).not.toHaveBeenCalled();
  });

  test("stays on screen and never calls onSend when an unready option rejects typed notes", () => {
    const onSend = mock(() => {});
    const onTextChange = mock((_next: string) => {});
    const take = mock((_words: string) => false);
    const ports: BoxPorts = {
      ...screenPorts("Guide me"),
      offer: { take, label: "Guide me" },
    };

    const sub = captureSubmission(
      { text: "warm editorial", onSend, onTextChange },
      ports,
    );
    sub.sendScreenAnswer();

    expect(take).toHaveBeenCalledTimes(1);
    expect(take).toHaveBeenCalledWith("warm editorial");
    expect(onTextChange).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
  });
});
