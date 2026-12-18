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
  onUserChanged?: (user: ServerUser) => void;
  onSignOut?: () => Promise<void>;
  requestedTab?: SettingsTab | "profiles";
  focusPreference?: string;
  focusSeq?: number;
  /** Where Settings was opened, to return to. */
  back?: { to: string; onBack: () => void };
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

function focusInUrl(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const requested = new URLSearchParams(window.location.search).get("focus");
  return requested !== null && requested.length > 0 ? requested : undefined;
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
function useTabInUrl(
  requestedTab?: SettingsTab | "profiles",
  focusPreference?: string,
  focusSeq?: number,
): [SettingsTab, (tab: SettingsTab) => void] {
  const normalizedRequested = normalizeTab(requestedTab);
  const requestKey = `${normalizedRequested ?? ""}:${focusPreference ?? ""}:${focusSeq ?? 0}`;
  let defaultTab: SettingsTab;
  if (normalizedRequested !== undefined) defaultTab = normalizedRequested;
  else if (focusPreference !== undefined) defaultTab = "preferences";
  else defaultTab = tabInUrl();
  const [picked, setPicked] = useState<{
    key: string;
    tab: SettingsTab;
  } | null>(null);
  let activeTab = defaultTab;
  if (picked?.key === requestKey) activeTab = picked.tab;
  const setActiveTab = (tab: SettingsTab) =>
    setPicked({ key: requestKey, tab });
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onPopState = () => setPicked({ key: requestKey, tab: tabInUrl() });
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [requestKey]);
  useEffect(() => {
    const addedView =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("view") !== "settings";
    return () =>
      writeSearch((search) => {
        search.delete("tab");
        search.delete("focus");
        if (addedView && search.get("view") === "settings")
          search.delete("view");
      });
  }, []);
  useEffect(() => {
    writeSearch((search) => {
      search.set("view", "settings");
      search.set("tab", activeTab);
      if (focusPreference !== undefined && activeTab === "preferences") {
        search.set("focus", focusPreference);
      }
    });
  }, [activeTab, focusPreference, focusSeq]);
  return [activeTab, setActiveTab];
}

export function useSettings({
  user = null,
  onSignOut,
  requestedTab,
  focusPreference,
  focusSeq = 0,
  back,
}: SettingsProps): Omit<SettingsViewProps, keyof SettingsSlots> {
  const [activeTab, setActiveTab] = useTabInUrl(
    requestedTab,
    focusPreference ?? focusInUrl(),
    focusSeq,
  );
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
    ...(back !== undefined ? { back } : {}),
    account: user && {
      name: user.name,
      email: user.email,
      signingOut,
      onSignOut: onSignOut ? () => void signOut(onSignOut) : null,
    },
  };
}
