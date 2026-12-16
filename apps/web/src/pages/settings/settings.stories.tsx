import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import collaborators from "./collaborators/collaborators.stories.tsx";
import { CollaboratorsView } from "./collaborators/collaborators.view.tsx";
import pluginSettings from "./plugins/plugin-settings.stories.tsx";
import { PluginSettingsView } from "./plugins/plugin-settings.view.tsx";
import preferences from "./preferences.stories.tsx";
import { BuilderPreferencesView } from "./preferences.view.tsx";
import providers from "./providers/providers.stories.tsx";
import { ProvidersSectionView } from "./providers/providers.view.tsx";
import secrets from "./secrets.stories.tsx";
import { SecretsSectionView } from "./secrets.view.tsx";
import type { AccountProps, SettingsViewProps } from "./settings.types.ts";
import { SettingsDialog, SettingsView } from "./settings.view.tsx";

function Host(args: SettingsViewProps) {
  const [tab, setTab] = useState(args.tab);
  const [theme, setTheme] = useState(args.appearance.theme);
  return (
    <SettingsView
      {...args}
      tab={tab}
      onTabChange={setTab}
      appearance={{ theme, onThemeChange: setTheme }}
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
  args: {
    tab: "providers",
    onTabChange: fn(),
    providers: <ProvidersSectionView {...providers.args} />,
    preferences: <BuilderPreferencesView {...preferences.args} />,
    collaborators: <CollaboratorsView {...collaborators.args} />,
    secrets: <SecretsSectionView {...secrets.args} />,
    plugins: <PluginSettingsView {...pluginSettings.args} />,
    appearance: { theme: "system", onThemeChange: fn() },
    account,
    showCollaborators: true,
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof SettingsView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Models: Story = {};

const onClose = fn();

/** Open over the page as a large sheet; Escape and the close return to the page. */
export const InDialog: Story = {
  render: (args) => (
    <SettingsDialog open onClose={onClose}>
      <Host {...args} />
    </SettingsDialog>
  ),
  play: async ({ canvasElement }) => {
    onClose.mockClear();
    // The sheet is portalled out of the story's root.
    const body = within(canvasElement.ownerDocument.body);
    const sheet = await body.findByRole("dialog", { name: "Settings" });
    await userEvent.click(
      within(sheet).getByRole("tab", { name: "Preferences" }),
    );
    await expect(
      within(sheet).getByRole("tab", { name: "Preferences" }),
    ).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Escape}");
    await expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await expect(onClose).toHaveBeenCalledTimes(2);
  },
};

export const Preferences: Story = { args: { tab: "preferences" } };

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

export const About: Story = { args: { tab: "about" } };
