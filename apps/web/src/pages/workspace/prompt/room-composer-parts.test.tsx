import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { BoxPorts } from "./box-ports.tsx";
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

const working = { working: true, onStop: () => {} };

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
      "work leaves a card's buttons, with Stop behind them",
      working,
      { hidden: false, stops: true },
    ],
    [
      "a message on its way leaves a card's buttons",
      { busy: true },
      { hidden: false, stops: false },
    ],
    [
      "a message on its way while work runs leaves a card's buttons",
      { ...working, busy: true },
      { hidden: false, stops: true },
    ],
    [
      "words typed while work runs bring Send back",
      { ...working, text: "Make it blue" },
      { hidden: true, stops: false },
    ],
    [
      "comments that Send names go out while work runs",
      {
        ...working,
        comments: 2,
        onSendComments: () => {},
        sendLabel: "Make changes",
      },
      { hidden: true, stops: false },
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
});
