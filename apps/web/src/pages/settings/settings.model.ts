import { wording, type SettingsTab } from "../../config.ts";
import { useTheme } from "@corbits/react-ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getServerFeatures, type ServerUser } from "../../api/auth.ts";
import type { SettingsSlots, SettingsViewProps } from "./settings.types.ts";

export type SettingsProps = {
  onChanged: () => void;
  /** Who is signed in; the Account section names them. */
  user?: ServerUser | null;
  onSignOut?: () => Promise<void>;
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

/** Replaces rather than pushes, so switching tabs never adds a Back step. Only while Settings is
 * open: once Back has left it, the page's address is no longer Settings' to write. */
function writeSearch(edit: (search: URLSearchParams) => void): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (url.searchParams.get("view") !== "settings") return;
  edit(url.searchParams);
  window.history.replaceState(window.history.state, "", url);
}

/** Keeps the open tab in the address bar while Settings is open; closing it takes the tab away. */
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
    writeSearch((search) => {
      search.set("tab", activeTab);
    });
  }, [activeTab]);
  return [activeTab, setPicked];
}

export function useSettings({
  user = null,
  onSignOut,
}: SettingsProps): Omit<SettingsViewProps, keyof SettingsSlots> {
  const [activeTab, setActiveTab] = useTabInUrl();
  const { mode, setMode } = useTheme();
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
    tab: resolvedTab,
    onTabChange: setActiveTab,
    showCollaborators,
    showAccount,
    appearance: {
      theme: mode,
      onThemeChange: setMode,
    },
    account: user && {
      name: user.name,
      email: user.email,
      signingOut,
      onSignOut: onSignOut ? () => void signOut(onSignOut) : null,
    },
  };
}
