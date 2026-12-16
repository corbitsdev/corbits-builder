import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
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

function composerActionsHidden(
  overrides: Partial<RoomComposerViewProps>,
): boolean {
  const html = renderToStaticMarkup(
    <RoomComposerView {...baseComposer} {...overrides} />,
  );
  const match = /<div data-slot="composer-actions"([^>]*)><\/div>/.exec(html);
  expect(match).not.toBeNull();
  return /\bhidden(?:=""|(?=\s|$))/.test(match?.[1] ?? "");
}

describe("RoomComposerView composer-actions visibility", () => {
  test("keeps composer-actions visible while working is true from a running or paused plan step", () => {
    expect(composerActionsHidden({ working: true })).toBe(false);
  });

  test("hides composer-actions while busy, thinking, or streaming", () => {
    expect(composerActionsHidden({ busy: true })).toBe(true);
    expect(composerActionsHidden({ thinking: true })).toBe(true);
    expect(composerActionsHidden({ streaming: true })).toBe(true);
  });
});
