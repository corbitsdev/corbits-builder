import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import { wording } from "../../config.ts";
import type { ProjectPreferencesViewProps } from "./project-preferences.types.ts";
import { ProjectPreferencesView } from "./project-preferences.view.tsx";

const sandboxed: NonNullable<ProjectPreferencesViewProps["settings"]> = {
  root: "~/Builder",
  refusal: null,
  isolation: "sandbox",
};

function Host(args: ProjectPreferencesViewProps) {
  const [settings, setSettings] = useState(args.settings);
  return (
    <ProjectPreferencesView
      {...args}
      settings={settings}
      onChangeIsolation={(isolation) => {
        setSettings((current) => current && { ...current, isolation });
        args.onChangeIsolation(isolation);
      }}
    />
  );
}

const meta = {
  title: "Screens/Settings/Project preferences",
  component: ProjectPreferencesView,
  args: {
    settings: sandboxed,
    fault: null,
    onRetryRead: fn(),
    saving: false,
    saveError: null,
    onChooseRoot: fn() as ProjectPreferencesViewProps["onChooseRoot"],
    onChangeIsolation: fn(),
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof ProjectPreferencesView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Sandboxed: Story = {};

export const Unrestricted: Story = {
  args: { settings: { ...sandboxed, isolation: "none" } },
};

/** The saved projects folder is one no project can be made in. */
export const ProjectsFolderRefused: Story = {
  args: {
    settings: {
      ...sandboxed,
      root: "/Volumes/Work/Builder",
      refusal: wording.importProject.appFolderRefusal("outside_home"),
    },
  },
};

/** A browser has no folder dialog that gives a path, so the folder is only shown. */
export const InBrowser: Story = { args: { onChooseRoot: null } };

export const SaveFailed: Story = {
  args: { saveError: wording.settings.projectPreferences.saveFailed },
};

export const Loading: Story = { args: { settings: null } };

export const ReadFailed: Story = {
  args: {
    settings: null,
    fault: wording.settings.projectPreferences.readFailed,
  },
};
