import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ProjectCoverView } from "./project-cover.view.tsx";

const MOCKUP = `<!doctype html>
<html>
  <body style="margin:0;font-family:system-ui;background:#fbf7f1;color:#2b2118">
    <header style="padding:32px 48px;border-bottom:1px solid #e5dccf">
      <strong style="font-size:28px">Northside Bakery</strong>
    </header>
    <main style="padding:48px">
      <h1 style="font-size:56px;margin:0 0 16px">Saturday orders</h1>
      <p style="font-size:24px;margin:0">14 to bake, 3 to collect before noon.</p>
    </main>
  </body>
</html>`;

const mockupUrl = `data:text/html,${encodeURIComponent(MOCKUP)}`;

const meta = {
  title: "Screens/Projects/Cover",
  component: ProjectCoverView,
  args: {
    cover: { kind: "nothing" },
    title: "Bakery orders",
    tint: "var(--chart-2)",
    onNear: fn(),
  },
  decorators: [
    (Story) => (
      <div
        style={{
          width: 352,
          padding: 16,
          background: "var(--surface-overlay)",
        }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ProjectCoverView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The first page of the project's design, as a still picture. */
export const Mockup: Story = {
  args: {
    cover: { kind: "mockup", files: { url: mockupUrl, download: mockupUrl } },
  },
};

export const DocumentPage: Story = {
  args: { cover: { kind: "document", title: "Problem brief" } },
};

/** The sheet stands off its ground in the dark as it does in the light. */
export const DocumentPageDark: Story = {
  ...DocumentPage,
  globals: { mode: "dark" },
};

/** A long title wraps as a heading does, and the text under it runs off the foot. */
export const LongDocumentTitle: Story = {
  args: {
    cover: {
      kind: "document",
      title: "What the Saturday volunteers need from the ordering page",
    },
  },
};

export const Monogram: Story = {};

export const StillReading: Story = { args: { cover: { kind: "reading" } } };
