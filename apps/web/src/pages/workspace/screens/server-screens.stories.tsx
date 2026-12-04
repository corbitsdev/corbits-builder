import type { Meta, StoryObj } from "@storybook/react-vite";
import server from "@plugins/server/package.json";
import connectDefinition from "@plugins/server/src/connect/definition.ts";
import ConnectView from "@plugins/server/src/connect/view.tsx";
import { ScreenStory, storyScreen } from "./screen-story.tsx";

const connectScreen = storyScreen(
  "@corbits-builder/server connect",
  server.builder.actions["connect"],
  { screen: connectDefinition, view: ConnectView, data: undefined },
);

const meta = {
  title: "Screens/Plugins/Server",
  component: ScreenStory,
  args: {
    screen: connectScreen,
    state: "open",
    input: {},
    project: {},
    output: { saved: true },
  },
} satisfies Meta<typeof ScreenStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The story's host refuses every credential call, so the form's read of the project's server and its
 * ask for a key both fail: it offers a new server with no key yet and says a key could not be made.
 * The form's other states are under Server key form.
 */
export const ConnectKeyNotMade: Story = {};

export const Connected: Story = { args: { state: "answered" } };

export const Replied: Story = { args: { state: "replied" } };

export const Closed: Story = { args: { state: "closed" } };
