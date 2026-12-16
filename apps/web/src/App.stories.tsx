import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  AppView,
  BootView,
  NoProjectOpen,
  ProjectLoadFailure,
} from "./App.view.tsx";
import { wording } from "./config.ts";
import library from "./pages/projects/project-library.stories.tsx";
import { ProjectLibraryView } from "./pages/projects/project-library.view.tsx";
import projects from "./pages/projects/projects.stories.tsx";
import { ProjectsView } from "./pages/projects/projects.view.tsx";
import settings from "./pages/settings/settings.stories.tsx";
import {
  SettingsDialog,
  SettingsView,
} from "./pages/settings/settings.view.tsx";

const meta = {
  title: "Screens/Shell/App",
  component: AppView,
  parameters: { layout: "fullscreen" },
  args: {
    current: null,
    roomOpen: false,
    sidebar: {
      open: true,
      drawer: false,
      needsProvider: false,
      recent: [
        { id: "bakery", title: "Bakery orders" },
        { id: "walks", title: "Dog walking bookings" },
        { id: "rota", title: "Café staff rota" },
      ],
      onDismiss: fn(),
      onNewProject: fn(),
      onConnectModel: fn(),
      onOpenProject: fn(),
    },
    header: {
      tabs: [],
      selectedTab: null,
      startingTab: null,
      sidebarToggle: { open: true, onToggle: fn() },
      onHome: fn(),
      onSettings: fn(),
      onSelectTab: fn(),
      onCloseTab: fn(),
    },
    server: { state: "answering" },
    setupFault: null,
    page: <p>The page on screen.</p>,
    settingsOpen: false,
  },
} satisfies Meta<typeof AppView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SignedIn: Story = {};

export const SignedInDark: Story = { globals: { mode: "dark" } };

const openTabs = [
  { id: "bakery", title: "Bakery orders" },
  { id: "walks", title: "Dog walking bookings" },
  { id: "rota", title: "Café staff rota" },
];

/** The new project page stands alone under the header: no sidebar, Home marked, no tab chosen. */
export const Home: Story = {
  args: {
    current: "newProject",
    page: <ProjectsView {...projects.args} />,
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: wording.shell.home }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      canvas.queryByRole("complementary", { name: "Workspace" }),
    ).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: wording.shell.hideSidebar }),
    ).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: wording.shell.settings }),
    );
    await expect(args.header.onSettings).toHaveBeenCalled();
  },
};

/** Projects open as tabs; the one on screen is chosen, and its room fills the page below. */
export const OpenProjectTabs: Story = {
  args: {
    current: "project",
    roomOpen: true,
    header: { ...meta.args.header, tabs: openTabs, selectedTab: "walks" },
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("tab", { name: "Dog walking bookings" }),
    ).toHaveAttribute("aria-selected", "true");
    await userEvent.click(canvas.getByRole("tab", { name: "Café staff rota" }));
    await expect(args.header.onSelectTab).toHaveBeenCalledWith("rota");
  },
};

/** In a project the header's toggle, before Home, shows and hides the room's sidebar. */
export const SidebarToggle: Story = {
  args: {
    current: "project",
    roomOpen: true,
    header: { ...meta.args.header, tabs: openTabs, selectedTab: "walks" },
  },
  play: async ({ args, canvasElement }) => {
    const toggle = within(canvasElement).getByRole("button", {
      name: wording.shell.hideSidebar,
    });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(toggle);
    await expect(args.header.sidebarToggle.onToggle).toHaveBeenCalled();
  },
};

/** In the desktop app the header is the title bar, the traffic lights at its start. */
export const DesktopShell: Story = {
  args: {
    current: "newProject",
    header: { ...meta.args.header, tabs: openTabs },
    page: <ProjectsView {...projects.args} />,
  },
  globals: { shell: "desktop" },
};

export const HomeDark: Story = {
  args: { current: "newProject" },
  globals: { mode: "dark" },
};

/** The Projects page, like the new project page, has no sidebar. */
export const Library: Story = {
  args: {
    current: "library",
    page: <ProjectLibraryView {...library.args} />,
  },
};

/** Settings opens over the page it was opened from, which stays beneath it. */
export const Settings: Story = {
  args: {
    current: "library",
    page: <ProjectLibraryView {...library.args} />,
    settingsOpen: true,
  },
  render: (args) => (
    <>
      <AppView {...args} />
      <SettingsDialog open onClose={fn()}>
        <SettingsView {...settings.args} />
      </SettingsDialog>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The open sheet hides the page from assistive tech, the header with it.
    await expect(
      canvas.getByRole("button", {
        name: wording.shell.settings,
        hidden: true,
      }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      within(canvasElement.ownerDocument.body).getByRole("dialog", {
        name: wording.settings.title,
      }),
    ).toBeVisible();
  },
};

export const NeedsModel: Story = {
  args: { sidebar: { ...meta.args.sidebar, needsProvider: true } },
};

/** A project's room draws its own sidebar, so the workspace's steps aside. */
export const RoomOpen: Story = {
  args: { current: "project", roomOpen: true },
};

export const SidebarHidden: Story = {
  args: {
    current: "project",
    sidebar: { ...meta.args.sidebar, open: false },
    header: {
      ...meta.args.header,
      sidebarToggle: { open: false, onToggle: fn() },
    },
  },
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
