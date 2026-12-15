import { useMemo, type ReactNode } from "react";
import {
  useComposerBridge,
  type ComposerBridgeConfig,
  type PromptAsk,
  type PromptToken,
} from "./composer-bridge.tsx";

export type { PromptAsk, PromptToken };

export type PluginComposerConfig = ComposerBridgeConfig;

export type PluginComposer = {
  hostsPrimaryAction: boolean;
  renderPrimaryAction: (action: ReactNode) => ReactNode;
};

/** Connects a plugin surface to the host prompt composer slots with safe defaults outside the host. */
export function usePlugin(composer?: PluginComposerConfig): {
  composer: PluginComposer;
} {
  const bridge = useComposerBridge(composer);
  const hostPrimaryAction = bridge?.renderPrimaryAction ?? null;
  const composerControl = useMemo<PluginComposer>(
    () => ({
      hostsPrimaryAction: hostPrimaryAction !== null,
      renderPrimaryAction: (action: ReactNode) =>
        hostPrimaryAction === null ? null : hostPrimaryAction(action),
    }),
    [hostPrimaryAction],
  );
  return { composer: composerControl };
}
