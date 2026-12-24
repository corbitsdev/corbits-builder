import type { ReactNode } from "react";
import type { ThemeMode } from "@corbits/react-ui";
import type { SettingsTab } from "../../config.ts";
import type { FeedbackDialogViewProps } from "../../components/feedback-dialog/feedback-dialog.types.ts";
import type { AppIcon } from "../../lib/desktop-bridge.ts";

/** The sections that read the server for themselves, each drawn only while its tab is open. */
export type SettingsSlots = {
  providers: ReactNode;
  preferences: (general: ReactNode) => ReactNode;
  collaborators: ReactNode;
  secrets: ReactNode;
  plugins: ReactNode;
};

export type AppIconProps = {
  icon: AppIcon;
  onIconChange: (icon: AppIcon) => void;
};

export type AppearanceProps = {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  /** The desktop app's icon; null in a browser, which has none to pick, and the row is left out. */
  appIcon: AppIconProps | null;
  pointerCursors: boolean;
  onPointerCursorsChange: (enabled: boolean) => void;
};

export type AccountProps = {
  name: string;
  email: string;
  signingOut: boolean;
  /** Null where there is no way to sign out, and the button is left out. */
  onSignOut: (() => void) | null;
};

export type SettingsViewProps = SettingsSlots & {
  /** The open tab. */
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  /** The theme kept in this browser. */
  appearance: AppearanceProps;
  /** Who is signed in; null when nobody is. */
  account: AccountProps | null;
  /** Whether workspace collaboration is enabled via BUILDER_COLLABORATORS. */
  showCollaborators?: boolean;
  /** Whether account settings are shown (hidden in single-user mode). */
  showAccount?: boolean;
  /** Where Settings was opened; the arrow and Escape return there. */
  back?: { to: string; onBack: () => void };
  /** The workspace's technical feedback form, the one the workspace sidebar opens too. */
  feedback: FeedbackDialogViewProps;
};
