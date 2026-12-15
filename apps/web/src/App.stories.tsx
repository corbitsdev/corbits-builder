import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  AppView,
  BootView,
  NoProjectOpen,
  ProjectLoadFailure,
} from "./App.view.tsx";
import { productName, wording } from "./config.ts";
import library from "./pages/projects/project-library.stories.tsx";
import { ProjectLibraryView } from "./pages/projects/project-library.view.tsx";
import projects from "./pages/projects/projects.stories.tsx";
import { ProjectsView } from "./pages/projects/projects.view.tsx";
import settings from "./pages/settings/settings.stories.tsx";
import { SettingsView } from "./pages/settings/settings.view.tsx";

const meta = {
  title: "Screens/Shell/App",
  component: AppView,
  parameters: { layout: "fullscreen" },
  args: {
    current: null,
    roomOpen: false,
    sidebar: {
      name: "Acme product team",
      open: true,
      drawer: false,
      needsProvider: false,
      recent: [
        { id: "bakery", title: "Bakery orders" },
        { id: "walks", title: "Dog walking bookings" },
        { id: "rota", title: "Café staff rota" },
      ],
      onToggleSidebar: fn(),
      onNewProject: fn(),
      onConnectModel: fn(),
      onOpenProject: fn(),
      onProjects: fn(),
      onSettings: fn(),
      onPreferences: fn(),
    },
    server: { state: "answering" },
    setupFault: null,
    page: <p>The page on screen.</p>,
  },
} satisfies Meta<typeof AppView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SignedIn: Story = {};

export const SignedInDark: Story = { globals: { mode: "dark" } };

/** The new project page stands alone: no sidebar, the mark in one corner and Settings in the other. */
export const Home: Story = {
  args: {
    current: "newProject",
    page: <ProjectsView {...projects.args} />,
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(productName)).toBeVisible();
    await expect(
      canvas.queryByRole("complementary", { name: "Workspace" }),
    ).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Settings" }));
    await expect(args.sidebar.onSettings).toHaveBeenCalled();
  },
};

export const HomeDark: Story = {
  args: { current: "newProject" },
  globals: { mode: "dark" },
};

/** The Projects page keeps the new project page's corner and no sidebar. */
export const Library: Story = {
  args: {
    current: "library",
    page: <ProjectLibraryView {...library.args} />,
  },
};

export const Settings: Story = {
  args: {
    current: "settings",
    page: <SettingsView {...settings.args} />,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Settings" }),
    ).toHaveAttribute("aria-current", "page");
  },
};

export const NeedsModel: Story = {
  args: { sidebar: { ...meta.args.sidebar, needsProvider: true } },
};

/** A project's room draws its own sidebar, so the workspace's steps aside. */
export const RoomOpen: Story = {
  args: { current: "project", roomOpen: true },
};

export const SidebarCollapsed: Story = {
  args: { sidebar: { ...meta.args.sidebar, open: false } },
};

export const NarrowDrawer: Story = {
  args: { sidebar: { ...meta.args.sidebar, open: true, drawer: true } },
  globals: { viewport: { value: "mobile1" } },
};

export const OpensRecentProject: Story = {
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Café staff rota" }),
    );
    await expect(args.sidebar.onOpenProject).toHaveBeenCalledWith("rota");
  },
};

export const NoRecentProjects: Story = {
  args: { sidebar: { ...meta.args.sidebar, recent: [] } },
};

export const ServerNotAnswering: Story = {
  args: { server: { state: "notAnswering" } },
};

export const SetupFailed: Story = {
  args: { setupFault: "The server did not answer in time. Try again." },
};

export const NoProjectToShow: Story = {
  args: { current: "project", page: <NoProjectOpen /> },
};

export const ProjectLoadFailed: Story = {
  args: {
    current: "project",
    page: (
      <ProjectLoadFailure
        detail={wording.projectLoadFailure.notListed}
        onRetry={fn()}
        onBackToProjects={fn()}
      />
    ),
  },
};

export const Starting: Story = { render: () => <BootView wait="starting" /> };

export const StillStarting: Story = { render: () => <BootView wait="slow" /> };

export const WaitingForServer: Story = {
  render: () => <BootView wait="offline" />,
};
