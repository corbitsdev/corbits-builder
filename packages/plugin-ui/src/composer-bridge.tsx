import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";

/**
 * A screen puts its value in the slot and puts undefined back when it leaves.
 */
export type PromptSlot<Value> = (value: Value | undefined) => void;

/**
 * Takes the words sent from the prompt box, which may be empty.
 */
export type PromptTake = (words: string) => boolean | Promise<boolean>;

/** A screen's claim on Send in the prompt box. */
export type PromptOffer = {
  take: PromptTake;
  /** Send's label with nothing typed, such as "Send feedback · 2 comments"; null when Send sends only words. */
  label: string | null;
};

type PromptOption = {
  id: string;
  label: string;
  /** An empty string shows no line. */
  description: string;
};

export type PromptAsk = {
  topic: string;
  question: string;
  options: readonly PromptOption[];
  chosen: string | undefined;
  disabled: boolean;
  onPick: (id: string) => void;
};

export type PromptToken = {
  label: string;
  disabled: boolean;
  onRemove: () => void;
};

/**
 * Single typed bridge between an active plugin surface and the host prompt composer.
 * Replaces the seven legacy prompt contexts with one typed context.
 */
export type ComposerBridge = {
  /** Renders a surface's buttons into the prompt action row when active. */
  renderActions: ((buttons: ReactNode) => ReactNode) | null;
  /** Renders a single forward action when the surface covers the page. */
  renderPrimaryAction: ((action: ReactNode) => ReactNode) | null;
  /** Overrides the prompt input placeholder while the surface is active. */
  setPlaceholder: PromptSlot<string> | null;
  /** Captures submitted text from the prompt box when the surface handles feedback. */
  setOffer: PromptSlot<PromptOffer> | null;
  /** Shows a structured choice prompt above the typing row. */
  setAsk: PromptSlot<PromptAsk> | null;
  /** Shows removable selection chips in the typing row. */
  setTokens: PromptSlot<readonly PromptToken[]> | null;
  /** Temporarily locks the decision button with a short reason (such as "Unsaved changes"). */
  setDecisionBlock: PromptSlot<string> | null;
};

export const ComposerBridgeContext = createContext<ComposerBridge | null>(null);

export function ComposerBridgeProvider({
  value,
  children,
}: {
  value: ComposerBridge | null;
  children: ReactNode;
}) {
  return (
    <ComposerBridgeContext.Provider value={value}>
      {children}
    </ComposerBridgeContext.Provider>
  );
}

/** Puts a value in a slot while the surface holds one, and gives the slot back after. */
function useSlot<Value>(
  set: PromptSlot<Value> | null,
  value: Value | undefined,
) {
  useEffect(() => {
    if (set === null || value === undefined) return;
    set(value);
    return () => set(undefined);
  }, [set, value]);
}

function useLatest<Value>(value: Value) {
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  });
  return latest;
}

export type ComposerBridgeConfig = {
  placeholder?: string | undefined;
  decisionBlock?: string | undefined;
  send?: PromptTake | undefined;
  sendLabel?: string | null | undefined;
  ask?: PromptAsk | undefined;
  tokens?: readonly PromptToken[] | undefined;
};

/**
 * Lets a plugin surface fill the shared prompt box while it is shown: the placeholder, the
 * decision lock, Send (with its label), a question, and removable chips.
 */
export function useComposerBridge(
  config: ComposerBridgeConfig = {},
): ComposerBridge | null {
  const bridge = useContext(ComposerBridgeContext);
  const { send, sendLabel = null, ask, tokens = [] } = config;
  useSlot(bridge?.setPlaceholder ?? null, config.placeholder);
  useSlot(bridge?.setDecisionBlock ?? null, config.decisionBlock);

  // The host keeps one taker, question and chip set for as long as the surface offers them and
  // calls the surface's latest. A view rebuilds its question and chips on each render, so only
  // their drawn content (JSON leaves out the callbacks) counts as a change.
  const latestSend = useLatest(send);
  const latestAsk = useLatest(ask);
  const latestTokens = useLatest(tokens);
  const setOffer = bridge?.setOffer ?? null;
  const setAsk = bridge?.setAsk ?? null;
  const setTokens = bridge?.setTokens ?? null;
  const offered = send !== undefined;
  const drawnAsk = JSON.stringify(ask);
  const drawnTokens = JSON.stringify(tokens);

  useEffect(() => {
    if (setOffer === null || !offered) return;
    setOffer({
      take: (words) => latestSend.current?.(words) ?? false,
      label: sendLabel,
    });
    return () => setOffer(undefined);
  }, [setOffer, offered, sendLabel, latestSend]);

  useEffect(() => {
    const current = latestAsk.current;
    if (setAsk === null || current === undefined) return;
    setAsk({ ...current, onPick: (id) => latestAsk.current?.onPick(id) });
    return () => setAsk(undefined);
  }, [setAsk, drawnAsk, latestAsk]);

  useEffect(() => {
    const current = latestTokens.current;
    if (setTokens === null || current.length === 0) return;
    setTokens(
      current.map((token, index) => ({
        ...token,
        onRemove: () => latestTokens.current[index]?.onRemove(),
      })),
    );
    return () => setTokens(undefined);
  }, [setTokens, drawnTokens, latestTokens]);

  return bridge;
}
