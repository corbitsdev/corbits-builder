import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { wording } from "../../../config.ts";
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
