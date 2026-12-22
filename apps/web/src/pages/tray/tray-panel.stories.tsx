import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { wording } from "../../config.ts";
import { TrayPanelView } from "./tray-panel.view.tsx";

const LONG_TITLE =
  "i would love to create an app to help me track taking care of my dog";

const WALLPAPER =
  "radial-gradient(circle at 80% 15%, #c9a27e, transparent 45%), linear-gradient(135deg, #5f7386, #8f8579 55%, #4f6156)";

const meta = {
  title: "Screens/Tray panel",
  component: TrayPanelView,
  parameters: { layout: "fullscreen" },
  // The panel paints no ground, so a story stands it on a picture under a veil, in place of the
  // system's translucent material.
  decorators: [
    (Story) => (
      <div style={{ width: 360, background: WALLPAPER }}>
        <div
          style={{
            background:
              "color-mix(in srgb, var(--wb-background) 72%, transparent)",
          }}
        >
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    projects: [],
    sent: {},
    onAnswer: fn(),
    onShow: fn(),
    onOpen: fn(),
    onNewProject: fn(),
    onSettings: fn(),
    onQuit: fn(),
  },
} satisfies Meta<typeof TrayPanelView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NeedsYou: Story = {
  args: {
    projects: [
      { projectId: "site", title: "Portfolio site", state: "done" },
      {
        projectId: "dog",
        title: LONG_TITLE,
        state: "question",
        text: "What kind of app would you like for tracking your dog's care?",
        choice: {
          questionId: "q1",
          promptId: "kind",
          options: [
            {
              label: "Web app (Recommended)",
              description:
                "Open it from a link on your phone or computer, with nothing to install.",
            },
            {
              label: "Native phone app",
              description:
                "Install it on your phone. An app store usually requires a developer account.",
            },
            {
              label: "Desktop app",
              description: "Install it on your computer and use it there.",
            },
          ],
        },
      },
      {
        projectId: "rota",
        title: "Café staff rota",
        state: "working",
        text: "Set up the database",
      },
      {
        projectId: "bakery",
        title: "Bakery orders",
        state: "approval",
        text: "Product brief",
      },
      { projectId: "invoices", title: "Invoice reader", state: "error" },
    ],
  },
  play: async ({ args, canvas, userEvent }) => {
    // Picked by its place: Open Builder, then the waiting projects, whatever the feed's order.
    const [show, first] = canvas.getAllByRole("button");
    await expect(first).toHaveTextContent(LONG_TITLE);
    await userEvent.tab();
    await expect(show).toHaveFocus();
    await userEvent.tab();
    await expect(first).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onOpen).toHaveBeenCalledWith("dog");
    // An option answers the question with its whole label, as the agent wrote it.
    await userEvent.click(canvas.getByRole("button", { name: /^Web app/ }));
    await expect(args.onAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "dog" }),
      "Web app (Recommended)",
    );
  },
};

/** After an option is pressed: the options wait until the feed says the question is answered. */
export const Sending: Story = {
  args: { ...NeedsYou.args, sent: { q1: "sending" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent("Sending…");
    await expect(
      canvas.getByRole("button", { name: /^Web app/ }),
    ).toBeDisabled();
  },
};

/** An answer the server refused: the person can press again or open the project. */
export const NotSent: Story = {
  args: { ...NeedsYou.args, sent: { q1: "failed" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "That answer was not sent.",
    );
    await expect(
      canvas.getByRole("button", { name: /^Web app/ }),
    ).toBeEnabled();
  },
};

export const NeedsYouDark: Story = {
  ...NeedsYou,
  globals: { mode: "dark" },
};

/** Past its tallest, the list scrolls and the commands stay put. */
export const ManyProjects: Story = {
  args: {
    projects: Array.from({ length: 16 }, (_, index) => ({
      projectId: String(index),
      title: `Project ${String(index + 1)}`,
      state: index < 6 ? "question" : "done",
    })),
  },
};

export const Empty: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText(wording.tray.empty)).toBeVisible();
  },
};

export const SignedOut: Story = { args: { projects: "signedOut" } };
