import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { BoxPorts } from "./box-ports.tsx";
import { composer } from "./prompt-box.fixtures.ts";
import { RoomDockView } from "./prompt-box.view.tsx";

const ports = (disabled: boolean): BoxPorts => ({
  setActionsAt: () => {},
  toRow: () => null,
  placeholder: undefined,
  setPlaceholder: () => {},
  offer: { take: () => true, label: null },
  setOffer: () => {},
  ask: undefined,
  setAsk: () => {},
  token: { label: "Use Corner bakery", disabled, onRemove: () => {} },
  setToken: () => {},
});

/** The chip's cross, as the box draws it. */
function chipCross(html: string) {
  const cross = /data-slot="box-token".*?(<button[^>]*>)/s.exec(html)?.[1];
  if (cross === undefined) throw new Error("No chip in the box");
  return cross;
}

test.each([
  ["locks while the screen's answer is on its way", true, false, true],
  ["locks while the box sends", false, true, true],
  ["stays removable otherwise", false, false, false],
])("a screen's chip %s", (_, screenPending, busy, disabled) => {
  const html = renderToStaticMarkup(
    <RoomDockView dock={{ ...composer, busy }} ports={ports(screenPending)} />,
  );
  expect(chipCross(html).includes('disabled=""')).toBe(disabled);
});
