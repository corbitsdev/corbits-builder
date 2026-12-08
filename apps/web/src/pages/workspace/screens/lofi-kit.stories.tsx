import type { ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  LofiBar,
  LofiButton,
  LofiCard,
  LofiCardGrid,
  LofiChip,
  LofiDetail,
  LofiDivider,
  LofiEmptyState,
  LofiFilterBar,
  LofiForm,
  LofiIcon,
  LofiInput,
  LofiList,
  LofiListRow,
  LofiNavItem,
  LofiPageHeader,
  LofiSidebar,
  LofiSidebarCardsScreen,
  LofiSidebarListScreen,
  LofiSidebarTableScreen,
  LofiStatsRow,
  LofiTable,
  LofiTopBar,
  LofiTopBarListScreen,
} from "@plugins/designer/src/decide-layout/lofi-kit/index.tsx";

function Specimen({
  label,
  width,
  children,
}: {
  label: string;
  width?: number | undefined;
  children: ReactNode;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, width }}>
      <span
        style={{
          fontSize: 13,
          fontWeight: 500,
          color: "var(--wb-muted-foreground)",
        }}
      >
        {label}
      </span>
      {children}
    </div>
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/LofiKit",
  parameters: { layout: "padded" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Atomic marks: Bar tones, Button kinds, Chip kinds, Icon, Input, Divider (Figma 245:4). */
export const Marks: Story = {
  render: () => (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 40,
        alignItems: "flex-start",
      }}
    >
      <Specimen label="Bar">
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <LofiBar tone="heading" />
          <LofiBar tone="strong" />
          <LofiBar tone="line" />
          <LofiBar tone="subline" />
          <LofiBar tone="nav" />
          <LofiBar tone="label" />
        </div>
      </Specimen>
      <Specimen label="Button">
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <LofiButton kind="primary" />
          <LofiButton kind="secondary" />
        </div>
      </Specimen>
      <Specimen label="Chip">
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <LofiChip kind="status" />
          <LofiChip kind="action" />
          <LofiChip kind="tab" />
        </div>
      </Specimen>
      <Specimen label="Icon">
        <LofiIcon />
      </Specimen>
      <Specimen label="Input">
        <LofiInput />
      </Specimen>
      <Specimen label="Divider">
        <LofiDivider />
      </Specimen>
    </div>
  ),
};

/** Navigation primitives: NavItem states, Sidebar, and TopBar (Figma 245:34). */
export const Navigation: Story = {
  render: () => (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 40,
        alignItems: "flex-start",
      }}
    >
      <Specimen label="Nav item">
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <LofiNavItem nav="side" />
          <LofiNavItem nav="side" current />
          <LofiNavItem nav="top" />
          <LofiNavItem nav="top" current />
        </div>
      </Specimen>
      <Specimen label="Sidebar">
        <LofiSidebar />
      </Specimen>
      <Specimen label="Top bar" width={420}>
        <LofiTopBar />
      </Specimen>
    </div>
  ),
};

/** Composable wireframe blocks built from Marks (Figma 246:11). */
export const Blocks: Story = {
  render: () => (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 36,
        alignItems: "flex-start",
      }}
    >
      <Specimen label="Page header" width={292}>
        <LofiPageHeader />
      </Specimen>
      <Specimen label="List row" width={293}>
        <LofiListRow />
      </Specimen>
      <Specimen label="List" width={293}>
        <LofiList />
      </Specimen>
      <Specimen label="Table" width={292}>
        <LofiTable />
      </Specimen>
      <Specimen label="Card" width={93}>
        <LofiCard />
      </Specimen>
      <Specimen label="Card grid" width={291}>
        <LofiCardGrid />
      </Specimen>
      <Specimen label="Stats row" width={292}>
        <LofiStatsRow />
      </Specimen>
      <Specimen label="Filter bar" width={292}>
        <LofiFilterBar />
      </Specimen>
      <Specimen label="Form" width={292}>
        <LofiForm />
      </Specimen>
      <Specimen label="Detail" width={292}>
        <LofiDetail />
      </Specimen>
      <Specimen label="Empty state" width={292}>
        <LofiEmptyState />
      </Specimen>
    </div>
  ),
};

/** Composed screens assembled from Navigation + Blocks (Figma 246:226). */
export const Screens: Story = {
  render: () => (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(380px, 420px))",
        gap: 28,
      }}
    >
      <Specimen label="Sidebar · list">
        <LofiSidebarListScreen />
      </Specimen>
      <Specimen label="Top bar · list">
        <LofiTopBarListScreen />
      </Specimen>
      <Specimen label="Sidebar · table">
        <LofiSidebarTableScreen />
      </Specimen>
      <Specimen label="Sidebar · cards">
        <LofiSidebarCardsScreen />
      </Specimen>
    </div>
  ),
};
