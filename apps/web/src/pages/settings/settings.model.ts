import { wording, type SettingsTab } from "../../config.ts";
import { useTheme } from "@corbits/react-ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getServerFeatures, type ServerUser } from "../../api/auth.ts";
import type { FeedbackDialogViewProps } from "../../components/feedback-dialog/feedback-dialog.types.ts";
import {
  desktopBridge,
  useDesktopCommand,
  type AppIcon,
} from "../../lib/desktop-bridge.ts";
import {
  usePointerCursorsSetting,
  writePointerCursors,
} from "../../lib/pointer-cursors-setting.ts";
import type {
  AppIconProps,
  SettingsSlots,
  SettingsViewProps,
} from "./settings.types.ts";

export type SettingsProps = {
  onChanged: () => void;
  /** Who is signed in; the Account section names them. */
  user?: ServerUser | null;
  onUserChanged?: (user: ServerUser) => void;
  onSignOut?: () => Promise<void>;
  /** Where Settings was opened, to return to. */
  back?: { to: string; onBack: () => void };
  /** The workspace's technical feedback form, which About opens. */
  feedback: FeedbackDialogViewProps;
};

function isSettingsTab(value: string | null): value is SettingsTab {
  return value !== null && Object.hasOwn(wording.settings.tab, value);
}

function normalizeTab(
  value: string | null | undefined,
): SettingsTab | undefined {
  if (value === "profiles") return "providers";
  if (value === undefined) return undefined;
  return isSettingsTab(value) ? value : undefined;
}

function tabInUrl(): SettingsTab {
  if (typeof window === "undefined") return "providers";
  const requested = new URLSearchParams(window.location.search).get("tab");
  return normalizeTab(requested) ?? "providers";
}

/** Replaces rather than pushes, so switching tabs never adds a Back step. */
function writeSearch(edit: (search: URLSearchParams) => void): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  edit(url.searchParams);
  window.history.replaceState(window.history.state, "", url);
}

/** Keeps the open tab in the address bar while Settings is shown, and takes
 * back on leaving only the parameters it added. */
function useTabInUrl(): [SettingsTab, (tab: SettingsTab) => void] {
  const [picked, setPicked] = useState<SettingsTab | null>(null);
  const activeTab = picked ?? tabInUrl();
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onPopState = () => setPicked(tabInUrl());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(() => {
    const addedView =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("view") !== "settings";
    return () =>
      writeSearch((search) => {
        search.delete("tab");
        if (addedView && search.get("view") === "settings")
          search.delete("view");
      });
  }, []);
  useEffect(() => {
    writeSearch((search) => {
      search.set("view", "settings");
      search.set("tab", activeTab);
    });
  }, [activeTab]);
  return [activeTab, setPicked];
}

const APP_ICON_QUERY_KEY = ["desktop", "appIcon"] as const;

/** The desktop app's icon, once its main process has said which; null in a browser. */
function useAppIcon(): AppIconProps | null {
  const queryClient = useQueryClient();
  // A local, so the check below narrows it inside the handler too.
  const bridge = desktopBridge;
  const query = useQuery({
    queryKey: APP_ICON_QUERY_KEY,
    queryFn: async () => (await bridge?.appIcon.get()) ?? null,
    enabled: bridge !== undefined,
    staleTime: Infinity,
    meta: { persist: false },
  });
  const icon = query.data ?? null;
  if (bridge === undefined || icon === null) return null;
  return {
    icon,
    onIconChange: (next: AppIcon) => {
      queryClient.setQueryData(APP_ICON_QUERY_KEY, next);
      void bridge.appIcon.set(next);
    },
  };
}

export function useSettings({
  user = null,
  onSignOut,
  back,
  feedback,
}: SettingsProps): Omit<SettingsViewProps, keyof SettingsSlots> {
  const [activeTab, setActiveTab] = useTabInUrl();
  // Cmd+, in the desktop app, while Settings is already open.
  useDesktopCommand("openPreferences", () => setActiveTab("preferences"));
  const { mode, setMode } = useTheme();
  const appIcon = useAppIcon();
  const pointerCursors = usePointerCursorsSetting();
  const features = useQuery({
    queryKey: ["server-features"],
    queryFn: getServerFeatures,
    staleTime: 60_000,
    meta: { persist: false },
  });
  const showCollaborators = features.data?.collaborators === true;
  const showAccount = features.data?.singleUser !== true;
  let resolvedTab = activeTab;
  if (resolvedTab === "collaborators" && !showCollaborators)
    resolvedTab = "providers";
  if (resolvedTab === "account" && !showAccount) resolvedTab = "providers";
  const [signingOut, setSigningOut] = useState(false);
  const signOut = async (leave: () => Promise<void>) => {
    setSigningOut(true);
    try {
      await leave();
    } finally {
      setSigningOut(false);
    }
  };
  return {
    feedback,
    tab: resolvedTab,
    onTabChange: setActiveTab,
    showCollaborators,
    showAccount,
    appearance: {
      theme: mode,
      onThemeChange: setMode,
      appIcon,
      pointerCursors,
      onPointerCursorsChange: writePointerCursors,
    },
    ...(back !== undefined ? { back } : {}),
    account: user && {
      name: user.name,
      email: user.email,
      signingOut,
      onSignOut: onSignOut ? () => void signOut(onSignOut) : null,
    },
  };
}
