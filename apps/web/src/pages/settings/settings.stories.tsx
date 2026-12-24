import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import feedback from "../../components/feedback-dialog/feedback-dialog.stories.tsx";
import collaborators from "./collaborators/collaborators.stories.tsx";
import { CollaboratorsView } from "./collaborators/collaborators.view.tsx";
import pluginSettings from "./plugins/plugin-settings.stories.tsx";
import { PluginSettingsView } from "./plugins/plugin-settings.view.tsx";
import preferences from "./preferences.stories.tsx";
import {
  BuilderPreferencesView,
  GeneralPreferencesGroup,
} from "./preferences.view.tsx";
import providers from "./providers/providers.stories.tsx";
import { ProvidersSectionView } from "./providers/providers.view.tsx";
import secrets from "./secrets.stories.tsx";
import { SecretsSectionView } from "./secrets.view.tsx";
import { wording } from "../../config.ts";
import type { AccountProps, SettingsViewProps } from "./settings.types.ts";
import { SettingsView } from "./settings.view.tsx";

function Host(args: SettingsViewProps) {
  const [tab, setTab] = useState(args.tab);
  const [theme, setTheme] = useState(args.appearance.theme);
  const { appIcon } = args.appearance;
  const [icon, setIcon] = useState(appIcon?.icon ?? "blueprint");
  const [pointerCursors, setPointerCursors] = useState(
    args.appearance.pointerCursors,
  );
  return (
    <SettingsView
      {...args}
      tab={tab}
      onTabChange={setTab}
      appearance={{
        theme,
        onThemeChange: setTheme,
        appIcon: appIcon && {
          icon,
          onIconChange: (next) => {
            setIcon(next);
            appIcon.onIconChange(next);
          },
        },
        pointerCursors,
        onPointerCursorsChange: (enabled) => {
          setPointerCursors(enabled);
          args.appearance.onPointerCursorsChange(enabled);
        },
      }}
    />
  );
}

const account: AccountProps = {
  name: "Ada Park",
  email: "ada@example.com",
  signingOut: false,
  onSignOut: fn(),
};

const meta = {
  title: "Screens/Settings/Settings",
  component: SettingsView,
  parameters: { layout: "fullscreen" },
  // Settings stands on the page surface in the app, whose white its tables and hovers are tuned to.
  decorators: [
    (Story) => (
      <div data-surface="page">
        <Story />
      </div>
    ),
  ],
  args: {
    tab: "providers",
    onTabChange: fn(),
    providers: <ProvidersSectionView {...providers.args} />,
    preferences: (general) => (
      <>
        <GeneralPreferencesGroup {...preferences.args}>
          {general}
        </GeneralPreferencesGroup>
        <BuilderPreferencesView {...preferences.args} />
      </>
    ),
    collaborators: <CollaboratorsView {...collaborators.args} />,
    secrets: <SecretsSectionView {...secrets.args} />,
    plugins: <PluginSettingsView {...pluginSettings.args} />,
    appearance: {
      theme: "system",
      onThemeChange: fn(),
      appIcon: null,
      pointerCursors: false,
      onPointerCursorsChange: fn(),
    },
    account,
    showCollaborators: true,
    back: { to: "Bakery orders", onBack: fn() },
    feedback: { ...feedback.args, open: false, onOpenChange: fn() },
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof SettingsView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Models: Story = {};

/** The arrow returns to where Settings came from, and so does Escape. */
export const Back: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Back to Bakery orders" }),
    );
    await expect(args.back?.onBack).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Escape}");
    await expect(args.back?.onBack).toHaveBeenCalledTimes(2);
  },
};

/** In a browser there is no app icon to pick. */
export const Preferences: Story = {
  args: { tab: "preferences" },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByRole("radiogroup", {
        name: wording.settings.general.appIcon,
      }),
    ).toBeNull();
    const toggle = canvas.getByRole("switch", {
      name: wording.settings.general.pointerCursors,
    });
    await expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await expect(args.appearance.onPointerCursorsChange).toHaveBeenCalledWith(
      true,
    );
  },
};

/** The desktop app adds a pick of its own icon. */
export const DesktopPreferences: Story = {
  args: {
    tab: "preferences",
    appearance: {
      theme: "system",
      onThemeChange: fn(),
      appIcon: { icon: "blueprint", onIconChange: fn() },
      pointerCursors: false,
      onPointerCursorsChange: fn(),
    },
  },
  globals: { shell: "desktop" },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("radio", {
        name: wording.settings.general.appIcons.wireframe,
      }),
    );
    await expect(args.appearance.appIcon?.onIconChange).toHaveBeenCalledWith(
      "wireframe",
    );
  },
};

export const Plugins: Story = { args: { tab: "plugins" } };

export const Collaborators: Story = { args: { tab: "collaborators" } };

/** Without BUILDER_COLLABORATORS the Collaborators tab is left out. */
export const CollaboratorsOff: Story = { args: { showCollaborators: false } };

export const Secrets: Story = { args: { tab: "secrets" } };

export const Account: Story = { args: { tab: "account" } };

export const SigningOut: Story = {
  args: { tab: "account", account: { ...account, signingOut: true } },
};

export const SignedOut: Story = { args: { tab: "account", account: null } };

/** Single-user mode has no account to show. */
export const SingleUser: Story = { args: { showAccount: false } };

export const About: Story = {
  args: { tab: "about" },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.feedback.open,
      }),
    );
    await expect(args.feedback.onOpenChange).toHaveBeenCalledWith(true);
  },
};
