import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import type { CollaboratorsViewProps } from "./collaborators.types.ts";
import { CollaboratorsView } from "./collaborators.view.tsx";

function Host(args: CollaboratorsViewProps) {
  const [email, setEmail] = useState(args.email);
  const [roleId, setRoleId] = useState(args.roleId);
  return (
    <CollaboratorsView
      {...args}
      email={email}
      onEmailChange={setEmail}
      roleId={roleId}
      onRoleChange={setRoleId}
    />
  );
}

const roles = [
  { id: "role_owner", name: "Owner", description: "Everything, billing too" },
  { id: "role_editor", name: "Editor", description: "Builds and publishes" },
  { id: "role_viewer", name: "Viewer", description: null },
];

const invitations = [
  { id: "inv_1", email: "lee@example.com", expires: "6 days left" },
  { id: "inv_2", email: "sam@example.com", expires: "1 day left" },
];

const meta = {
  title: "Screens/Settings/Collaborators",
  component: CollaboratorsView,
  args: {
    fault: null,
    notice: null,
    you: { name: "Ada Park", email: "ada@example.com" },
    yourRoles: ["Owner"],
    roles,
    email: "",
    onEmailChange: fn(),
    roleId: "",
    onRoleChange: fn(),
    busy: false,
    canInvite: false,
    onInvite: fn(),
    invitations: [],
    onRevoke: fn(),
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof CollaboratorsView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NoInvitations: Story = {};

export const Loading: Story = { args: { yourRoles: null, roles: null } };

export const Failed: Story = {
  args: {
    yourRoles: null,
    roles: null,
    fault: "Your role does not let you manage invitations.",
  },
};

/** With no roles there is nothing an invitation could grant. */
export const NoRoles: Story = { args: { yourRoles: [], roles: [] } };

export const OpenInvitations: Story = { args: { invitations } };

export const ReadyToInvite: Story = {
  args: { email: "lee@example.com", roleId: "role_editor", canInvite: true },
};

/** An invitation is being made; the form and each Revoke wait. */
export const Inviting: Story = {
  args: {
    email: "lee@example.com",
    roleId: "role_editor",
    canInvite: true,
    busy: true,
    invitations: invitations.slice(1),
  },
};

export const Invited: Story = {
  args: {
    invitations,
    notice:
      "Invitation created for lee@example.com. Their link: https://builder.example.com/invite/9f2c. Email delivery is not configured, so share the link yourself.",
  },
};
