import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import type { LiveAppViewProps } from "./live-app.types.ts";
import { LiveAppView } from "./live-app.view.tsx";

const SAMPLE_CHECKLIST = [
  "- [x] Home page renders daily sourdough bake schedule",
  "- [x] Cart updates loaf quantities and pickup time",
  "- [ ] Checkout confirmation email preview",
].join("\n");

const SAMPLE_FILES: LiveAppViewProps["files"] = [
  {
    id: "download-code",
    label: "Download the code",
    onSelect: fn(),
  },
];

function Frame(args: LiveAppViewProps) {
  return (
    <div style={{ height: 540, display: "flex", flexDirection: "column" }}>
      <LiveAppView {...args} />
    </div>
  );
}

const meta = {
  title: "Screens/Workspace/LiveAppPreview",
  component: LiveAppView,
  parameters: {
    layout: "fullscreen",
  },
  args: {
    app: { state: "loading" },
    demoLogin: undefined,
    checklist: null,
    files: SAMPLE_FILES,
    onRetry: fn(),
  },
  render: (args) => <Frame {...args} />,
} satisfies Meta<typeof LiveAppView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const LoadingPreview: Story = {
  tags: ["visual"],
  args: {
    app: { state: "loading" },
  },
};

export const ErrorWithRetry: Story = {
  tags: ["visual"],
  args: {
    app: {
      state: "error",
      reason: "Could not reach the app preview server. Try again.",
    },
    onRetry: fn(),
  },
};

export const RunningApp: Story = {
  tags: ["visual"],
  args: {
    app: {
      state: "running",
      url: "about:blank",
    },
    demoLogin: {
      email: "baker@example.com",
      password: "demo-password",
    },
    checklist: SAMPLE_CHECKLIST,
  },
};

export const InstallingDependencies: Story = {
  tags: ["visual"],
  args: {
    app: {
      state: "starting",
      phase: "installing",
      version: "Version 2",
      log: ["bun install", "Resolved 142 packages in 1.2s"],
    },
  },
};

export const BuildFailed: Story = {
  tags: ["visual"],
  args: {
    app: {
      state: "failed",
      error: "The dev server exited with code 1.",
      log: [
        "error: Missing script 'dev' in package.json",
        "exited with status 1",
      ],
    },
  },
};
