import type { Meta, StoryObj } from "@storybook/react-vite";
import designer from "@plugins/designer/package.json";
import definition from "@plugins/designer/src/decide-layout/definition.ts";
import View from "@plugins/designer/src/decide-layout/view.tsx";
import { OverTheBox } from "./over-the-box.testing.tsx";
import { fullHeight, ScreenStory, storyScreen } from "./screen-story.tsx";

const screen = storyScreen(
  "@corbits-builder/designer decide-layout",
  designer.builder.actions["decide-layout"],
  { screen: definition, view: View, data: undefined },
);

// A computer app with nested pages and a compared list, so both questions are asked.
const bothQuestions = {
  mostlyOn: "computer",
  sections: [
    { name: "Picks", pages: ["This month", "Past picks"] },
    { name: "Members", pages: [] },
  ],
  lists: [
    { name: "Books", fields: ["Title", "Author", "Month"], compared: true },
  ],
};

const meta = {
  title: "Screens/Plugins/DesignerFlow/DecideLayout",
  component: ScreenStory,
  render: (props) => <OverTheBox {...props} width={736} />,
  parameters: { layout: "fullscreen" },
  args: {
    screen,
    state: "open",
    input: {},
    project: { "requirements.outline": bothQuestions },
    draft: { navigation: "top-bar", step: "records" },
    output: { navigation: "top-bar", records: "table" },
  },
  decorators: [fullHeight],
} satisfies Meta<typeof ScreenStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The recommended sidebar is picked and shows as a chip in the box. */
export const Navigation: Story = {};

/** Navigation went as a top bar, so the records diagrams draw one. The recommended table is picked. */
export const Records: Story = {
  args: { state: "chosen" },
};
/** While the answer is on its way, the whole screen is inert. */
export const Sending: Story = { args: { state: "sending" } };
/** One sentence shows above the actions, and the choice stays. */
export const Refused: Story = { args: { state: "refused" } };
export const Answered: Story = { args: { state: "answered" } };
export const Replied: Story = { args: { state: "replied" } };
export const Closed: Story = { args: { state: "closed" } };
/** This interface has no view for the screen. */
export const NotInstalled: Story = { args: { state: "missing" } };
