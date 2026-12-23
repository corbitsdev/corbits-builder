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
 * Takes the words sent from the prompt box, which may be empty. `attached` says files are attached
 * there: the host sends them with the surface's answer, so a surface only needs it to let files
 * stand in for words.
 */
export type PromptTake = (
  words: string,
  attached: boolean,
) => boolean | Promise<boolean>;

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

/** The comments a person left on a screen, shown in the box as the one comments chip. */
export type PromptComments = {
  /** Saved comments only: one still being written is not yet something to send. */
  count: number;
  disabled: boolean;
  /** Brings the comments into view. */
  onShow: () => void;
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
  /** Renders a surface's own controls above the typing row, where a question stands. */
  renderPanel: ((controls: ReactNode) => ReactNode) | null;
  /** Overrides the prompt input placeholder while the surface is active. */
  setPlaceholder: PromptSlot<string> | null;
  /** Captures submitted text from the prompt box when the surface handles feedback. */
  setOffer: PromptSlot<PromptOffer> | null;
  /** Shows a structured choice prompt above the typing row. */
  setAsk: PromptSlot<PromptAsk> | null;
  /** Shows removable selection chips in the typing row. */
  setTokens: PromptSlot<readonly PromptToken[]> | null;
  /** Shows the comments chip for comments left on the surface. */
  setComments: PromptSlot<PromptComments> | null;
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
  send?: PromptTake | undefined;
  sendLabel?: string | null | undefined;
  ask?: PromptAsk | undefined;
  tokens?: readonly PromptToken[] | undefined;
  comments?: PromptComments | undefined;
};

/**
 * Lets a plugin surface fill the shared prompt box while it is shown: the placeholder,
 * Send (with its label), a question, removable chips, and its comments.
 */
export function useComposerBridge(
  config: ComposerBridgeConfig = {},
): ComposerBridge | null {
  const bridge = useContext(ComposerBridgeContext);
  const { send, sendLabel = null, ask, tokens = [], comments } = config;
  useSlot(bridge?.setPlaceholder ?? null, config.placeholder);

  // The host keeps one taker, question and chip set for as long as the surface offers them and
  // calls the surface's latest. A view rebuilds its question and chips on each render, so only
  // their drawn content (JSON leaves out the callbacks) counts as a change.
  const latestSend = useLatest(send);
  const latestAsk = useLatest(ask);
  const latestTokens = useLatest(tokens);
  const latestComments = useLatest(comments);
  const setOffer = bridge?.setOffer ?? null;
  const setAsk = bridge?.setAsk ?? null;
  const setTokens = bridge?.setTokens ?? null;
  const setComments = bridge?.setComments ?? null;
  const offered = send !== undefined;
  const drawnAsk = JSON.stringify(ask);
  const drawnTokens = JSON.stringify(tokens);
  // No comments shows no chip, as no chips do.
  const drawnComments =
    comments === undefined || comments.count === 0
      ? undefined
      : JSON.stringify(comments);

  useEffect(() => {
    if (setOffer === null || !offered) return;
    setOffer({
      take: (words, attached) => latestSend.current?.(words, attached) ?? false,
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

  useEffect(() => {
    const current = latestComments.current;
    if (
      setComments === null ||
      drawnComments === undefined ||
      current === undefined
    )
      return;
    setComments({
      ...current,
      onShow: () => latestComments.current?.onShow(),
      onRemove: () => latestComments.current?.onRemove(),
    });
    return () => setComments(undefined);
  }, [setComments, drawnComments, latestComments]);

  return bridge;
}
