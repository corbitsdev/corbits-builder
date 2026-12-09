/**
 * What a screen can reach in the prompt box from wherever it is drawn: the slot where Send stands,
 * the box's placeholder and what Send sends. A card waiting inside the box hands over its whole row
 * of buttons; a screen in the plugin space beside the box hands over its row and its forward action
 * alike, whichever it draws, so the box keeps the one main action, and may ask one question above
 * the typing row and show its pick as a chip in it.
 */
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
  /** The pick a screen over the page shows as a chip in the typing row, if any. */
  token: PromptToken | undefined;
  setToken: PromptSlot<PromptToken>;
};

export function useBoxPorts(): BoxPorts {
  const [actionsAt, setActionsAt] = useState<HTMLDivElement | null>(null);
  const [placeholder, setPlaceholder] = useState<string>();
  const [offer, setOffer] = useState<PromptOffer>();
  const [ask, setAsk] = useState<PromptAsk>();
  const [token, setToken] = useState<PromptToken>();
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
      token,
      setToken,
    }),
    [toRow, placeholder, offer, ask, token],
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
  let tokenAt: BoxPorts["setToken"] | null = null;
  if (as === "space") {
    askAt = ports.setAsk;
    tokenAt = ports.setToken;
  }
  return (
    <ActionsSlot value={on ? ports.toRow : null}>
      <PromptAction value={as === "space" ? ports.toRow : null}>
        <PromptPlaceholder value={on ? ports.setPlaceholder : null}>
          <PromptSend value={on ? ports.setOffer : null}>
            <PromptAsk value={askAt}>
              <PromptToken value={tokenAt}>{children}</PromptToken>
            </PromptAsk>
          </PromptSend>
        </PromptPlaceholder>
      </PromptAction>
    </ActionsSlot>
  );
}
