import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  LayoutQuestion,
  type LayoutOption,
} from "@plugins/designer/src/decide-layout/layout-question.tsx";
import {
  LofiCardsScreen,
  LofiSidebarListScreen,
  LofiTableScreen,
  LofiTopBarListScreen,
  type LofiNavigation,
} from "@plugins/designer/src/decide-layout/lofi-kit/index.tsx";

const navigationPick: LofiNavigation = "sidebar";

const words = {
  label: "Layout options",
  recommended: "Recommended",
};

const navigationOptions: readonly LayoutOption[] = [
  {
    id: "sidebar",
    title: "Sidebar",
    description: "Shows every section at once, with room to add more.",
    diagram: <LofiSidebarListScreen />,
  },
  {
    id: "top-bar",
    title: "Top bar",
    description: "Leaves the full width of the screen for your content.",
    diagram: <LofiTopBarListScreen />,
  },
];

const dataPresentationOptions: readonly LayoutOption[] = [
  {
    id: "table",
    title: "Table",
    description: "Compare many orders at a glance and sort by any column.",
    diagram: <LofiTableScreen navigation={navigationPick} />,
  },
  {
    id: "cards",
    title: "Cards",
    description: "Easier to read and tap, especially on a phone.",
    diagram: <LofiCardsScreen navigation={navigationPick} />,
  },
];

function InteractiveLayoutQuestion(
  props: ComponentProps<typeof LayoutQuestion>,
) {
  const [selectedId, setSelectedId] = useState<string | null>(props.selectedId);
  return (
    <LayoutQuestion
      {...props}
      selectedId={selectedId}
      onSelect={(id) => {
        setSelectedId(id);
        props.onSelect?.(id);
      }}
    />
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/LayoutQuestions",
  component: LayoutQuestion,
  render: (args) => <InteractiveLayoutQuestion {...args} />,
  parameters: { layout: "padded" },
  args: {
    onSelect: fn(),
  },
} satisfies Meta<typeof LayoutQuestion>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Navigation layout choice: Sidebar vs Top bar, composed with Lo-fi kit screens (Hi-fi 105:281). */
export const Navigation: Story = {
  args: {
    words: { ...words, label: "Navigation layout" },
    options: navigationOptions,
    selectedId: navigationPick,
    recommended: {
      id: "sidebar",
      reason:
        "Because you already have four sections, and adding one or two more could run out of room across the top.",
    },
  },
};

/** Data presentation layout choice: Table vs Cards, composed with Lo-fi kit screens (Hi-fi 105:485). */
export const DataPresentation: Story = {
  args: {
    words: { ...words, label: "Record presentation" },
    options: dataPresentationOptions,
    selectedId: "cards",
    recommended: {
      id: "cards",
      reason:
        "Because counter staff will mostly check orders on their phones, where cards are a little easier to tap.",
    },
  },
};

/** Nothing chosen yet: neither option is ringed, though one is still recommended. */
export const NothingChosen: Story = {
  args: {
    ...Navigation.args,
    selectedId: null,
  },
};

/** In a pane as narrow as the room's, the options stack. */
export const NarrowPane: Story = {
  args: Navigation.args,
  decorators: [
    (Story) => (
      <div style={{ width: 480 }}>
        <Story />
      </div>
    ),
  ],
};
