import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { BoxPorts } from "./box-ports.tsx";
import { composer } from "./prompt-box.fixtures.ts";
import { RoomDockView } from "./prompt-box.view.tsx";

const noop = () => {};
const chip = (label: string, disabled = false) => ({
  label,
  disabled,
  onRemove: noop,
});

function renderDock(
  opts: {
    busy?: boolean;
    screenPending?: boolean;
    screenSend?: BoxPorts["screenSend"];
    tokens?: BoxPorts["tokens"];
  } = {},
) {
  const ports: BoxPorts = {
    setActionsAt: noop,
    toRow: () => null,
    placeholder: undefined,
    setPlaceholder: noop,
    offer: { take: () => true, label: null },
    setOffer: noop,
    ask: undefined,
    setAsk: noop,
    tokens: opts.tokens ?? [chip("Use Quiet", opts.screenPending ?? false)],
    setTokens: noop,
    screenSend: opts.screenSend,
    setScreenSend: noop,
  };
  return renderToStaticMarkup(
    <RoomDockView
      dock={{ ...composer, busy: opts.busy ?? false }}
      ports={ports}
    />,
  );
}

const sendDisabled = (html: string) =>
  /(<button[^>]*type="submit"[^>]*>)/s
    .exec(html)?.[1]
    ?.includes('aria-disabled="true"');

const chipDisabled = (html: string) =>
  /data-slot="box-token".*?(<button[^>]*>)/s
    .exec(html)?.[1]
    ?.includes('disabled=""');

test("screenSend fault shows alert without disabling Send; sending disables Send", () => {
  const fault = "The hub was away.";
  const withFault = renderDock({ screenSend: { sending: false, fault } });
  expect(withFault).toMatch(new RegExp(`role="alert"[^>]*>${fault}<`));
  expect(sendDisabled(withFault)).toBe(false);
  expect(
    sendDisabled(
      renderDock({ screenSend: { sending: true, fault: undefined } }),
    ),
  ).toBe(true);
});

test("screen chip locks while pending or busy and multiple chips render in order", () => {
  expect(chipDisabled(renderDock({ screenPending: true }))).toBe(true);
  expect(chipDisabled(renderDock({ busy: true }))).toBe(true);
  expect(chipDisabled(renderDock())).toBe(false);

  const html = renderDock({ tokens: [chip("Sidebar"), chip("1 comment")] });
  const labels = [
    ...html.matchAll(/data-slot="box-token".*?<span[^>]*>(.*?)</gs),
  ].map((m) => m[1]);
  expect(labels).toEqual(["Sidebar", "1 comment"]);
});
