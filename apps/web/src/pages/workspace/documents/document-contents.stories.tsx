import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { DocumentContents } from "./document-contents.tsx";

const meta = {
  title: "Components/Workspace/DocumentContents",
  component: DocumentContents,
  args: {
    id: "contents",
    open: true,
    sections: [
      { id: "section-in-short", title: "In short", commented: false },
      { id: "section-who-has-it", title: "Who has it", commented: true },
      {
        id: "section-what-it-must-do",
        title: "What it must do",
        commented: true,
      },
      {
        id: "section-not-in-the-first-version",
        title: "Not in the first version",
        commented: false,
      },
    ],
    current: "section-who-has-it",
    onOpen: fn(),
  },
  // The open section is shaded against the room's ground, so the story needs it behind.
  decorators: [
    (Story) => (
      <div style={{ padding: 24, background: "var(--wb-background)" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DocumentContents>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithComments: Story = {};

export const AtTheTop: Story = { args: { current: null } };

export const Folded: Story = { args: { open: false } };
