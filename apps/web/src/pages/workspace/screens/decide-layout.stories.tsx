import type { Meta, StoryObj } from "@storybook/react-vite";
import designer from "@plugins/designer/package.json";
import definition from "@plugins/designer/src/decide-layout/definition.ts";
import View from "@plugins/designer/src/decide-layout/view.tsx";
import { ScreenStory, storyScreen } from "./screen-story.tsx";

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
  args: {
    screen,
    state: "chosen",
    input: {},
    project: { "requirements.outline": bothQuestions },
    draft: { navigation: "top-bar" },
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 960 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ScreenStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Both questions, each recommending a layout with its reason; the records diagrams draw the top
 * bar the person picked. On a phone app only the records question is asked, over the navigation
 * its mockups draw.
 */
export const BothQuestions: Story = { args: { inThread: true } };
