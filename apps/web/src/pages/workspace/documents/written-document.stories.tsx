import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import { wording } from "../../../config.ts";
import {
  markdownFiles,
  PROBLEM_BRIEF,
  PROBLEM_BRIEF_V1,
} from "./document.fixtures.tsx";
import { splitLeadingHeading } from "./reading-selection.ts";
import type { WrittenDocumentViewProps } from "./written-document.types.ts";
import { WrittenDocumentView } from "./written-document.view.tsx";

const BRIEF = splitLeadingHeading(PROBLEM_BRIEF).body;
const BRIEF_V1 = splitLeadingHeading(PROBLEM_BRIEF_V1).body;

const ORDERS_PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="200"><rect width="640" height="200" fill="#faf7f2"/><rect x="24" y="24" width="592" height="48" rx="8" fill="#e98428"/><rect x="24" y="96" width="592" height="40" rx="8" fill="#fff" stroke="#ddd"/></svg>',
)}`;

const MANUAL = [
  "## Taking an order",
  "",
  "Press **New order**, type what the customer wants and when they collect it, then press **Save**.",
  "",
  "![The order list on a Saturday](docs/pictures/orders.png)",
].join("\n");

const noComments = {
  drafts: [],
  onSave: fn(),
  onDelete: fn(),
} satisfies WrittenDocumentViewProps["comments"];

const twoComments = {
  ...noComments,
  drafts: [
    {
      id: "texts",
      quote: "Counter staff who answer the phone mid-shift",
      occurrence: 0,
      comment:
        "Some regulars text their order to the counter. Count texts too?",
    },
    {
      id: "allergy",
      quote: "Flag allergies and dietary needs",
      occurrence: 0,
      comment: "Should the cake label show the allergy as well?",
    },
  ],
} satisfies WrittenDocumentViewProps["comments"];

const notes = {
  viewing: 2,
  newest: 2,
  reading: null,
  readError: null,
  readingForComparison: null,
} satisfies WrittenDocumentViewProps["notes"];

function KeptComments(args: WrittenDocumentViewProps) {
  const [drafts, setDrafts] = useState(args.comments?.drafts ?? []);
  return (
    <WrittenDocumentView
      {...args}
      comments={{
        drafts,
        onSave: ({ id, quote, occurrence, comment }) =>
          setDrafts((was) =>
            id === null
              ? [
                  ...was,
                  {
                    id: `comment:${String(was.length)}`,
                    quote,
                    occurrence,
                    comment,
                  },
                ]
              : was.map((item) =>
                  item.id === id ? { ...item, comment } : item,
                ),
          ),
        onDelete: (id) =>
          setDrafts((was) => was.filter((item) => item.id !== id)),
      }}
    />
  );
}

const meta = {
  title: "Screens/Workspace/WrittenDocument",
  component: WrittenDocumentView,
  parameters: { layout: "fullscreen" },
  args: {
    title: "Problem brief",
    files: markdownFiles,
    notes,
    body: { kind: "text", source: BRIEF },
    comments: noComments,
  },
  decorators: [
    (Story) => (
      <div
        style={{ display: "flex", flexDirection: "column", height: "100vh" }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof WrittenDocumentView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Filed: Story = {};

export const ReadingText: Story = { args: { body: { kind: "reading" } } };

export const OlderVersion: Story = {
  args: {
    notes: { ...notes, viewing: 1 },
    body: { kind: "text", source: BRIEF_V1 },
  },
};

export const ReadingVersion: Story = {
  args: { notes: { ...notes, reading: 1 } },
};

export const VersionReadFailed: Story = {
  args: { notes: { ...notes, readError: "The document could not be read." } },
};

export const HistoryUnavailable: Story = {
  args: { notes: { ...notes, historyError: "The server did not answer." } },
};

export const Comparing: Story = {
  args: {
    body: {
      kind: "comparison",
      before: BRIEF_V1,
      after: BRIEF,
      beforeVersion: 1,
      afterVersion: 2,
      onClose: fn(),
    },
  },
};

export const UserManualPage: Story = {
  args: {
    title: wording.documentTab.user_manual,
    files: [],
    notes: undefined,
    body: {
      kind: "text",
      source: MANUAL,
      images: new Map([["docs/pictures/orders.png", ORDERS_PICTURE]]),
    },
    comments: undefined,
  },
};

export const CommentsBesideThePage: Story = {
  args: { comments: twoComments },
  render: KeptComments,
  decorators: [
    (Story) => (
      <div style={{ display: "flex", width: 1440, height: "100vh" }}>
        <Story />
      </div>
    ),
  ],
};

export const CommentsFromThePassage: Story = {
  args: { comments: twoComments },
  render: KeptComments,
  decorators: [
    (Story) => (
      <div style={{ display: "flex", width: 1100, height: "100vh" }}>
        <Story />
      </div>
    ),
  ],
};

export const Dark: Story = { globals: { mode: "dark" } };
