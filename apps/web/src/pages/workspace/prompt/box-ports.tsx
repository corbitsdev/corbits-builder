import { useCallback, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ActionsSlot,
  PromptAction,
  PromptAsk,
  PromptPlaceholder,
  PromptSend,
  PromptToken,
  type PromptOffer,
  type PromptSlot,
} from "@corbits-builder/plugin-ui/screen-actions";
import { ScreenSendAt, type ScreenSend } from "../screens/question-outcome.tsx";

/**
 * What a screen can reach in the prompt box from wherever it is drawn: the slot where Send stands,
 * the box's placeholder and what Send sends. A card waiting inside the box hands over its whole row
 * of buttons; a screen in the plugin space beside the box hands over its row and its forward action
 * alike, whichever it draws, so the box keeps the one main action, and may ask one question above
 * the typing row and show its pick and what goes with it as chips in it.
 */

export type BoxPorts = {
  /** The typing row's slot, once the box has drawn it. */
  setActionsAt: (element: HTMLDivElement | null) => void;
  toRow: (buttons: ReactNode) => ReactNode;
  /** What the screen asks the words to be, while it says. */
  placeholder: string | undefined;
  setPlaceholder: PromptSlot<string>;
  /** The offer a screen in the box made for Send, if any. */
  offer: PromptOffer | undefined;
  setOffer: PromptSlot<PromptOffer>;
  /** The question a screen over the page asks in the box, if any. */
  ask: PromptAsk | undefined;
  setAsk: PromptSlot<PromptAsk>;
  /** What a screen over the page shows as chips in the typing row, its pick first, if any. */
  tokens: readonly PromptToken[] | undefined;
  setTokens: PromptSlot<readonly PromptToken[]>;
  /** How the answer of the screen beside the box is going, if it says. */
  screenSend: ScreenSend | undefined;
  setScreenSend: PromptSlot<ScreenSend>;
};

export function useBoxPorts(): BoxPorts {
  const [actionsAt, setActionsAt] = useState<HTMLDivElement | null>(null);
  const [placeholder, setPlaceholder] = useState<string>();
  const [offer, setOffer] = useState<PromptOffer>();
  const [ask, setAsk] = useState<PromptAsk>();
  const [tokens, setTokens] = useState<readonly PromptToken[]>();
  const [screenSend, setScreenSend] = useState<ScreenSend>();
  const toRow = useCallback(
    (buttons: ReactNode) =>
      actionsAt === null ? null : createPortal(buttons, actionsAt),
    [actionsAt],
  );
  return useMemo(
    () => ({
      setActionsAt,
      toRow,
      placeholder,
      setPlaceholder,
      offer,
      setOffer,
      ask,
      setAsk,
      tokens,
      setTokens,
      screenSend,
      setScreenSend,
    }),
    [toRow, placeholder, offer, ask, tokens, screenSend],
  );
}

/** Connects what it holds to the box: as the card waiting in it, as the screen beside it, or not. */
export function InBox({
  ports,
  as,
  children,
}: {
  ports: BoxPorts;
  as: "card" | "space" | null;
  children: ReactNode;
}) {
  const on = as !== null;
  // A card in the box asks and picks in itself; only a screen beside the box does so through it.
  let askAt: BoxPorts["setAsk"] | null = null;
  let tokenAt: BoxPorts["setTokens"] | null = null;
  let sendAt: BoxPorts["setScreenSend"] | null = null;
  if (as === "space") {
    askAt = ports.setAsk;
    tokenAt = ports.setTokens;
    sendAt = ports.setScreenSend;
  }
  return (
    <ActionsSlot value={on ? ports.toRow : null}>
      <PromptAction value={as === "space" ? ports.toRow : null}>
        <PromptPlaceholder value={on ? ports.setPlaceholder : null}>
          <PromptSend value={on ? ports.setOffer : null}>
            <PromptAsk value={askAt}>
              <PromptToken value={tokenAt}>
                <ScreenSendAt value={sendAt}>{children}</ScreenSendAt>
              </PromptToken>
            </PromptAsk>
          </PromptSend>
        </PromptPlaceholder>
      </PromptAction>
    </ActionsSlot>
  );
}
