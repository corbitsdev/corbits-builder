import { useCallback, useMemo, useState, type ReactNode } from "react";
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
import type { ScreenOffer } from "./box-submit.ts";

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
  /** Whether the box has drawn the slot; none stands while a missing provider replaces the row. */
  hasRow: boolean;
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
  /** The comments a screen over the page holds, if any. */
  comments: PromptComments | undefined;
  setComments: PromptSlot<PromptComments>;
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
  const [comments, setComments] = useState<PromptComments>();
  const [screenSend, setScreenSend] = useState<ScreenSend>();
  const toRow = useCallback(
    (buttons: ReactNode) =>
      actionsAt === null ? null : createPortal(buttons, actionsAt),
    [actionsAt],
  );
  const hasRow = actionsAt !== null;
  return useMemo(
    () => ({
      setActionsAt,
      hasRow,
      toRow,
      placeholder,
      setPlaceholder,
      offer,
      setOffer,
      ask,
      setAsk,
      tokens,
      setTokens,
      comments,
      setComments,
      screenSend,
      setScreenSend,
    }),
    [hasRow, toRow, placeholder, offer, ask, tokens, comments, screenSend],
  );
}

export function screenOffer(
  ports: Pick<BoxPorts, "offer" | "tokens">,
): ScreenOffer | undefined {
  if (ports.offer === undefined) return undefined;
  return { label: ports.offer.label, picked: ports.tokens !== undefined };
}

/** Connects what it holds to the box: as the card waiting in it, as the screen beside it, or not. */
export function InBox({
  ports,
  as,
  needsProvider = false,
  children,
}: {
  ports: BoxPorts;
  as: "card" | "space" | null;
  needsProvider?: boolean;
  children: ReactNode;
}) {
  const on = as !== null;
  const isSpace = as === "space";
  // A card in the box asks and picks in itself; only a screen beside the box does so through it.
  const renderActions = on && (isSpace || ports.hasRow) ? ports.toRow : null;
  const bridge = useMemo<ComposerBridge>(
    () => ({
      renderActions: needsProvider ? () => null : renderActions,
      renderPrimaryAction: isSpace ? ports.toRow : null,
      setPlaceholder: on ? ports.setPlaceholder : null,
      setOffer: on ? ports.setOffer : null,
      setAsk: isSpace ? ports.setAsk : null,
      setTokens: on ? ports.setTokens : null,
      setComments: isSpace ? ports.setComments : null,
    }),
    [on, isSpace, ports, needsProvider, renderActions],
  );
  return (
    <ComposerBridgeProvider value={bridge}>
      <ScreenSendAt value={isSpace ? ports.setScreenSend : null}>
        {children}
      </ScreenSendAt>
    </ComposerBridgeProvider>
  );
}
