import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  LayoutQuestion,
  type LayoutOption,
} from "@plugins/designer/src/decide-layout/layout-question.tsx";
import {
  LofiSidebarCardsScreen,
  LofiSidebarListScreen,
  LofiSidebarTableScreen,
  LofiTopBarListScreen,
} from "@plugins/designer/src/decide-layout/lofi-kit/index.tsx";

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
    diagram: <LofiSidebarTableScreen />,
  },
  {
    id: "cards",
    title: "Cards",
    description: "Easier to read and tap, especially on a phone.",
    diagram: <LofiSidebarCardsScreen />,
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
        props.onSelect(id);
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
    onExpand: fn(),
    disabled: false,
  },
} satisfies Meta<typeof LayoutQuestion>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Navigation layout choice: Sidebar vs Top bar, composed with Lo-fi kit screens (Hi-fi 105:281). */
export const Navigation: Story = {
  args: {
    label: "Navigation layout",
    options: navigationOptions,
    selectedId: "sidebar",
    recommendedId: "sidebar",
    recommendedReason:
      "Because you already have four sections, and adding one or two more could run out of room across the top.",
  },
};

/** Data presentation layout choice: Table vs Cards, composed with Lo-fi kit screens (Hi-fi 105:485). */
export const DataPresentation: Story = {
  args: {
    label: "Record presentation",
    options: dataPresentationOptions,
    selectedId: "cards",
    recommendedId: "cards",
    recommendedReason:
      "Because counter staff will mostly check orders on their phones, where cards are a little easier to tap.",
  },
};
