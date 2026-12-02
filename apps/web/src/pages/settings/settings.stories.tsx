import type { Meta, StoryObj } from "@storybook/react-vite";
import { wording } from "../../config.ts";
import { useState } from "react";
import { expect, fn, screen, userEvent, within } from "storybook/test";
import { CollaboratorsView } from "./collaborators.view.tsx";
import collaborators from "./collaborators.stories.tsx";
import { ProfilesView } from "./profiles.view.tsx";
import profiles from "./profiles.stories.tsx";
import { ProvidersSectionView } from "./providers.view.tsx";
import providers from "./providers.stories.tsx";
import { SecretsSectionView } from "./secrets.view.tsx";
import secrets from "./secrets.stories.tsx";
import {
  ExportDataDialogView,
  SettingsView,
  type ExportDataDialogViewProps,
  type SettingsViewProps,
} from "./settings.view.tsx";
import { WorkingPreferencesView } from "./working-preferences.view.tsx";
import workingPreferences, {
  Account as AccountPreferences,
} from "./working-preferences.stories.tsx";

// Holds what the page asks its host to keep: the open tab, the look and whether the export's
// dialog is open.
function Page(args: SettingsViewProps) {
  const [tab, setTab] = useState(args.tab);
  const [appearance, setAppearance] = useState(args.appearance);
  const [choosingExport, setChoosingExport] = useState(false);
  let exportDialog = args.exportDialog;
  if (choosingExport)
    exportDialog = (
      <ExportDialog {...exportData} onClose={() => setChoosingExport(false)} />
    );
  return (
    <SettingsView
      {...args}
      tab={tab}
      onTabChange={setTab}
      appearance={{
        ...appearance,
        onThemeChange: (theme) => setAppearance({ ...appearance, theme }),
      }}
      diagnostics={{
        onExport: () => {
          args.diagnostics.onExport();
          setChoosingExport(true);
        },
      }}
      exportDialog={exportDialog}
    />
  );
}

// Holds the projects the dialog asks its host to keep.
function ExportDialog(args: ExportDataDialogViewProps) {
  const [projects, setProjects] = useState(args.projects);
  return (
    <ExportDataDialogView
      {...args}
      projects={projects}
      onChoose={(projectId, chosen) =>
        setProjects(
          projects.map((project) => {
            if (project.id === projectId) return { ...project, chosen };
            return project;
          }),
        )
      }
      onChooseAll={(chosen) =>
        setProjects(projects.map((project) => ({ ...project, chosen })))
      }
    />
  );
}

const exportData: ExportDataDialogViewProps = {
  projects: [
    { id: "prj_bakery", title: "Bakery orders", chosen: true },
    { id: "prj_florist", title: "Florist site", chosen: true },
    { id: "prj_clinic", title: "Clinic bookings", chosen: true },
  ],
  projectsLoaded: true,
  onChoose: fn(),
  onChooseAll: fn(),
  exportState: { state: "idle" },
  onExport: fn(),
  onClose: fn(),
};

const account = {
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
    preferencesLoad: { state: "ready" },
    providers: <ProvidersSectionView {...providers.args} />,
    profiles: <ProfilesView {...profiles.args} />,
    collaborators: <CollaboratorsView {...collaborators.args} />,
    secrets: <SecretsSectionView {...secrets.args} />,
    workingPreferences: <WorkingPreferencesView {...workingPreferences.args} />,
    accountPreferences: (
      <WorkingPreferencesView
        {...workingPreferences.args}
        {...AccountPreferences.args}
      />
    ),
    appearance: {
      theme: "system",
      onThemeChange: fn(),
    },
    diagnostics: { onExport: fn() },
    exportDialog: null,
    account,
    back: { to: "Bakery orders", onBack: fn() },
  },
  render: (args) => <Page {...args} />,
} satisfies Meta<typeof SettingsView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Providers: Story = {};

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

export const Profiles: Story = { args: { tab: "profiles" } };

export const Preferences: Story = { args: { tab: "preferences" } };

/**
 * Who is signed in, the data export as one row, and whether a project's menu offers its trace.
 * Export data opens the dialog that asks which projects the export holds; Cancel closes it.
 */
export const Account: Story = {
  args: { tab: "account" },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const preference = canvasElement.querySelector<HTMLElement>(
      "#preference-row-export_trace",
    );
    if (!preference) throw new Error("Missing trace preference");
    await expect(within(preference).getAllByRole("radio")).toHaveLength(2);
    await expect(canvas.queryAllByRole("checkbox")).toHaveLength(0);
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.settings.diagnostics.exportData,
      }),
    );
    await expect(args.diagnostics.onExport).toHaveBeenCalledTimes(1);
    const dialog = within(await screen.findByRole("dialog"));
    await expect(
      dialog.getAllByRole("checkbox", { checked: true }),
    ).toHaveLength(exportData.projects.length);
    await userEvent.click(
      dialog.getByRole("button", { name: wording.action.cancel }),
    );
    await expect(screen.queryByRole("dialog")).toBeNull();
  },
};

/**
 * The export's dialog with every project chosen. With no project chosen there is nothing to
 * export.
 */
export const ExportData: Story = {
  args: { tab: "account", exportDialog: <ExportDialog {...exportData} /> },
  play: async () => {
    const copy = wording.settings.diagnostics;
    const dialog = within(await screen.findByRole("dialog"));
    const exportButton = dialog.getByRole("button", { name: copy.export });
    await userEvent.click(dialog.getByRole("button", { name: copy.clear }));
    await expect(
      dialog.queryAllByRole("checkbox", { checked: true }),
    ).toHaveLength(0);
    await expect(exportButton).toBeDisabled();
    await userEvent.click(
      dialog.getByRole("checkbox", { name: "Florist site" }),
    );
    await userEvent.click(exportButton);
    await expect(exportData.onExport).toHaveBeenCalledTimes(1);
    await userEvent.click(dialog.getByRole("button", { name: copy.selectAll }));
    await expect(
      dialog.getAllByRole("checkbox", { checked: true }),
    ).toHaveLength(exportData.projects.length);
  },
};

/** Some projects are left out of the export, so the toggle offers them all again. */
export const ExportDataSomeProjects: Story = {
  args: {
    tab: "account",
    exportDialog: (
      <ExportDialog
        {...exportData}
        projects={exportData.projects.map((project) => ({
          ...project,
          chosen: project.id === "prj_florist",
        }))}
      />
    ),
  },
};

/** No project is chosen, so there is nothing to export. */
export const ExportDataNoProjectChosen: Story = {
  args: {
    tab: "account",
    exportDialog: (
      <ExportDialog
        {...exportData}
        projects={exportData.projects.map((project) => ({
          ...project,
          chosen: false,
        }))}
      />
    ),
  },
};

/** The workspace has no project, so the dialog offers no list and the export can still be saved. */
export const ExportDataWithoutProjects: Story = {
  args: {
    tab: "account",
    exportDialog: <ExportDialog {...exportData} projects={[]} />,
  },
};

/** The projects are still being read, so there is nothing to choose and nothing to export yet. */
export const ExportDataReadingProjects: Story = {
  args: {
    tab: "account",
    exportDialog: (
      <ExportDialog {...exportData} projects={[]} projectsLoaded={false} />
    ),
  },
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(
      dialog.getByRole("button", { name: wording.settings.diagnostics.export }),
    ).toBeDisabled();
  },
};

/** More projects than fit: the list scrolls in place. */
export const ExportDataManyProjects: Story = {
  args: {
    tab: "account",
    exportDialog: (
      <ExportDialog
        {...exportData}
        projects={Array.from({ length: 24 }, (_, index) => ({
          id: `prj_${index}`,
          title: `Project ${index + 1}`,
          chosen: true,
        }))}
      />
    ),
  },
};

/** The workspace's diagnostics zip is on its way from the hub. */
export const ExportingData: Story = {
  args: {
    tab: "account",
    exportDialog: (
      <ExportDialog {...exportData} exportState={{ state: "exporting" }} />
    ),
  },
};

/** The export failed: the dialog says why and keeps the choices for another try. */
export const ExportDataFailed: Story = {
  args: {
    tab: "account",
    exportDialog: (
      <ExportDialog
        {...exportData}
        exportState={{
          state: "failed",
          message: wording.appVersion.refused,
        }}
      />
    ),
  },
};

/** The person's own sign-out is on its way to the hub. */
export const SigningOut: Story = {
  args: { tab: "account", account: { ...account, signingOut: true } },
};

/** Nobody is signed in, so the Account tab starts at the data export. */
export const AccountSignedOut: Story = {
  args: { tab: "account", account: null },
};

export const Collaborators: Story = { args: { tab: "collaborators" } };

export const Secrets: Story = { args: { tab: "secrets" } };

export const About: Story = { args: { tab: "about" } };

export const PreferencesLoading: Story = {
  args: { tab: "preferences", preferencesLoad: { state: "loading" } },
};

export const PreferencesReadFailed: Story = {
  args: {
    tab: "preferences",
    preferencesLoad: {
      state: "failed",
      fault: "Service Unavailable",
      onRetry: fn(),
    },
  },
};
