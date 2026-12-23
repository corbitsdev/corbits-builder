import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ComposerBridgeProvider,
  type ComposerBridge,
  type PromptAsk,
  type PromptComments,
  type PromptOffer,
  type PromptSlot,
  type PromptToken,
} from "@corbits-builder/plugin-ui/composer-bridge";
import { ScreenSendAt, type ScreenSend } from "../screens/question-outcome.tsx";

/**
 * What a screen can reach in the prompt box from wherever it is drawn: the slot where Send stands,
 * the box's placeholder and what Send sends. A card waiting inside the box hands over its whole row
 * of buttons; a screen in the plugin space beside the box hands over its row and its forward action
 * alike, whichever it draws, so the box keeps the one main action, and may ask one question or stand
 * its own controls above the typing row and show its pick and what goes with it as chips in it.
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
  /** What holds the controls a screen over the page keeps in the box, if any. */
  panel: HTMLElement | undefined;
  setPanel: PromptSlot<HTMLElement>;
  /** What a screen over the page shows as chips in the typing row, its pick first, if any. */
  tokens: readonly PromptToken[] | undefined;
  setTokens: PromptSlot<readonly PromptToken[]>;
  /** The comments a screen over the page holds, if any. */
  comments: PromptComments | undefined;
  setComments: PromptSlot<PromptComments>;
  /** How the answer of the screen beside the box is going, if it says. */
  screenSend: ScreenSend | undefined;
  setScreenSend: PromptSlot<ScreenSend>;
};

/** Draws a screen's controls in an element of their own, which the box holds while they are shown. */
function InPanel({
  setPanel,
  children,
}: {
  setPanel: PromptSlot<HTMLElement>;
  children: ReactNode;
}) {
  const [element] = useState(() => document.createElement("div"));
  useEffect(() => {
    setPanel(element);
    return () => setPanel(undefined);
  }, [setPanel, element]);
  return createPortal(children, element);
}

export function useBoxPorts(): BoxPorts {
  const [actionsAt, setActionsAt] = useState<HTMLDivElement | null>(null);
  const [placeholder, setPlaceholder] = useState<string>();
  const [offer, setOffer] = useState<PromptOffer>();
  const [ask, setAsk] = useState<PromptAsk>();
  const [panel, setPanel] = useState<HTMLElement>();
  const [tokens, setTokens] = useState<readonly PromptToken[]>();
  const [comments, setComments] = useState<PromptComments>();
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
      panel,
      setPanel,
      tokens,
      setTokens,
      comments,
      setComments,
      screenSend,
      setScreenSend,
    }),
    [toRow, placeholder, offer, ask, panel, tokens, comments, screenSend],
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
  const isSpace = as === "space";
  // A card in the box asks and picks in itself; only a screen beside the box does so through it.
  const bridge = useMemo<ComposerBridge>(
    () => ({
      renderActions: on ? ports.toRow : null,
      renderPrimaryAction: isSpace ? ports.toRow : null,
      renderPanel: isSpace
        ? (controls) => <InPanel setPanel={ports.setPanel}>{controls}</InPanel>
        : null,
      setPlaceholder: on ? ports.setPlaceholder : null,
      setOffer: on ? ports.setOffer : null,
      setAsk: isSpace ? ports.setAsk : null,
      setTokens: on ? ports.setTokens : null,
      setComments: isSpace ? ports.setComments : null,
    }),
    [on, isSpace, ports],
  );
  return (
    <ComposerBridgeProvider value={bridge}>
      <ScreenSendAt value={isSpace ? ports.setScreenSend : null}>
        {children}
      </ScreenSendAt>
    </ComposerBridgeProvider>
  );
}
