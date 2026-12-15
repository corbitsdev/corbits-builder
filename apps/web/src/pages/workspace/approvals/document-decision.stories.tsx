import type { Meta, StoryObj } from "@storybook/react-vite";
import { DocumentDecision } from "./document-decision.tsx";

const meta = {
  title: "Components/Workspace/Decisions",
  component: DocumentDecision,
  args: {
    approval: { approvalId: "approval-1", title: "Problem brief v2" },
  },
} satisfies Meta<typeof DocumentDecision>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Approved: Story = {};

export const ApprovedUnnamed: Story = {
  args: { approval: { approvalId: "approval-2" } },
};
