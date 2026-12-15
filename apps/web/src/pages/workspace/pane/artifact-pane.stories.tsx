import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn, screen } from "storybook/test";
import { wording } from "../../../config.ts";
import { LiveAppView } from "../app/live-app.view.tsx";
import { splitLeadingHeading } from "../documents/reading-selection.ts";
import { WrittenDocumentView } from "../documents/written-document.view.tsx";
import { ArtifactPane, type ArtifactPaneProps } from "./artifact-pane.tsx";
import type { DeliverableState } from "./deliverable-block.tsx";
import type { PaneDocument } from "./pane-documents.ts";

const brief: PaneDocument = {
  id: "problem_brief",
  title: "Problem brief",
  status: wording.documentStatus.approved(2),
  approved: true,
  unread: false,
};

const requirements: PaneDocument = {
  id: "product_requirements",
  title: "Product requirements",
  status: wording.documentStatus.drafted(1),
  approved: false,
  unread: true,
};

const orders: PaneDocument = {
  id: "saturday_orders",
  title: "saturday-orders.csv",
  status: wording.documentStatus.drafted(1),
  approved: false,
  unread: false,
};

const BRIEF_V1 = `# Problem brief

Small bakeries take cake orders by phone and lose some of them.
`;

const BRIEF_V2 = `# Problem brief

Small bakeries take cake orders by phone and on paper, and lose some of them on busy days.

## Who has it

- Owners who bake and serve at once
- Counter staff who answer the phone mid-shift
`;

const ORDERS_HTML =
  "<h1 style='font-family:system-ui'>Today's orders</h1><p style='font-family:system-ui'>66 orders, 9 for pickup before noon.</p>";

const briefDocument = {
  title: "Problem brief",
  mediaType: "text/markdown",
  content: BRIEF_V2,
  filedAt: "2026-10-30T12:00:00.000Z",
  version: 2,
  sha256: "a".repeat(64),
  before: {
    version: 1,
    content: BRIEF_V1,
    filedAt: "2026-10-30T11:00:00.000Z",
  },
  versions: [
    { version: 2, title: "Problem brief", mediaType: "text/markdown" },
    { version: 1, title: "Problem brief", mediaType: "text/markdown" },
  ],
};

const ready: DeliverableState = { status: "ready", document: briefDocument };

function Pane(args: ArtifactPaneProps) {
  const [selectedId, setSelectedId] = useState(args.selectedId);
  return (
    <div style={{ height: "100vh", display: "flex" }}>
      <ArtifactPane
        {...args}
        selectedId={selectedId}
        state={selectedId === null ? undefined : args.state}
        onSelect={setSelectedId}
      />
    </div>
  );
}

const meta = {
  title: "Screens/Workspace/DocumentPane",
  component: ArtifactPane,
  parameters: { layout: "fullscreen" },
  args: {
    projectTitle: "Bakery orders",
    documents: [brief, requirements],
    selectedId: brief.id,
    state: ready,
    onSelect: fn(),
    onSeen: fn(),
    open: true,
    onRetry: fn(),
    writtenDocument: (page) => (
      <WrittenDocumentView
        title={page.name}
        files={[]}
        body={{
          kind: "text",
          source: splitLeadingHeading(page.document.content).body,
        }}
      />
    ),
    pluginPane: () => null,
  },
  render: (args) => <Pane {...args} />,
} satisfies Meta<typeof ArtifactPane>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = { args: { documents: [], selectedId: null } };

export const Document: Story = {};

export const Loading: Story = { args: { state: { status: "loading" } } };

export const ReadError: Story = {
  args: {
    state: {
      status: "error",
      message: "The document could not be read.",
      retryable: true,
    },
  },
};

export const HtmlPage: Story = {
  args: {
    state: {
      status: "ready",
      document: {
        ...briefDocument,
        mediaType: "text/html",
        content: ORDERS_HTML,
        versions: [],
      },
    },
  },
};

export const AppAndManual: Story = {
  args: {
    manual: {
      markdown:
        "# Bakery orders\n\n## Taking an order\n\nPress **New order**, then **Save**.\n",
      pictures: {},
    },
    liveApp: (
      <LiveAppView
        app={{ state: "loading" }}
        demoLogin={undefined}
        checklist={null}
        files={[]}
        onRetry={fn()}
      />
    ),
  },
};

export const Sheet: Story = {
  args: {
    documents: [brief, orders],
    selectedId: orders.id,
    state: {
      status: "ready",
      document: {
        ...briefDocument,
        title: orders.title,
        mediaType: "text/plain",
        content:
          "Order,Cake,Collect\n101,Lemon drizzle,Sat 09:00\n102,Sourdough x4,Sat 10:30\n103,Carrot cake,Sat 14:00",
        version: 1,
        before: null,
        versions: [],
      },
    },
  },
};

export const VersionMenu: Story = {
  args: {
    state: {
      status: "ready",
      document: {
        ...briefDocument,
        mediaType: "text/html",
        content: ORDERS_HTML,
        before: {
          version: 1,
          content: "<h1 style='font-family:system-ui'>Today's orders</h1>",
          filedAt: "2026-10-30T11:00:00.000Z",
        },
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: wording.versions.menu(2) }),
    );
    await screen.findByRole("menuitem", {
      name: wording.versions.comparePrevious,
    });
  },
};
