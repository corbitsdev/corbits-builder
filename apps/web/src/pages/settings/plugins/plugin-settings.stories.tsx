import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn, screen, userEvent, within } from "storybook/test";
import { PLUGIN_ENABLED } from "@corbits-builder/schemas/plugin-settings";
import type {
  PluginGroup,
  PluginSettingsViewProps,
} from "./plugin-settings.types.ts";
import { PluginSettingsView } from "./plugin-settings.view.tsx";

const initialPlugins: readonly PluginGroup[] = [
  {
    plugin: "product",
    label: "Product",
    enabled: true,
    enabledProblem: null,
    save: "saved",
    incomplete: false,
    fields: [
      {
        key: "include-approaches",
        label: "Compare implementation approaches",
        description: "Draft side-by-side options before writing the build plan.",
        control: { kind: "toggle", on: true },
        problem: null,
      },
    ],
  },
  {
    plugin: "designer",
    label: "Designer",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [
      {
        key: "strict-contrast",
        label: "Require WCAG AA contrast",
        description: "Flag any foreground/background pair below 4.5:1.",
        control: { kind: "toggle", on: true },
        problem: null,
      },
    ],
  },
  {
    plugin: "coder",
    label: "Coder",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "presenter",
    label: "Presenter",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "publish",
    label: "Publish",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "cloudflare",
    label: "Cloudflare",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "digitalocean",
    label: "DigitalOcean",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "exa",
    label: "Exa Search",
    description: "Keyless web search fallback for models without native search.",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "server",
    label: "Your own server",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "stakeholder-approvals",
    label: "Stakeholder approvals",
    enabled: false,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [
      {
        key: "reviewers",
        label: "Default reviewers",
        description: "People who receive approval packages for review.",
        control: {
          kind: "list",
          rows: [
            {
              id: "row-1",
              cells: [
                {
                  property: "email",
                  label: "Email",
                  optional: false,
                  text: "lead@example.com",
                  problem: null,
                },
                {
                  property: "role",
                  label: "Role",
                  optional: true,
                  text: "Product owner",
                  problem: null,
                },
              ],
            },
          ],
        },
        problem: null,
      },
    ],
  },
];

function Host(args: PluginSettingsViewProps) {
  const [plugins, setPlugins] = useState(args.plugins);

  const handleToggle = (pluginId: string, key: string, on: boolean) => {
    args.onToggle(pluginId, key, on);
    setPlugins((current) =>
      current === null
        ? null
        : current.map((group) => {
            if (group.plugin !== pluginId) return group;
            if (key === PLUGIN_ENABLED) return { ...group, enabled: on };
            return {
              ...group,
              fields: group.fields.map((field) =>
                field.key === key && field.control.kind === "toggle"
                  ? { ...field, control: { kind: "toggle", on } }
                  : field,
              ),
            };
          }),
    );
  };

  return (
    <PluginSettingsView
      {...args}
      plugins={plugins}
      onToggle={handleToggle}
    />
  );
}

const meta = {
  title: "Screens/Settings/Plugins",
  component: PluginSettingsView,
  args: {
    plugins: initialPlugins,
    fault: null,
    onRetryRead: fn(),
    onToggle: fn(),
    onRowText: fn(),
    onAddRow: fn(() => "row-new"),
    onRemoveRow: fn(),
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof PluginSettingsView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const ConfigureDialogOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Configure Stakeholder approvals" }),
    );
    await screen.findByRole("dialog");
  },
};

export const Loading: Story = {
  args: {
    plugins: null,
  },
};

export const Empty: Story = {
  args: {
    plugins: [],
  },
};

export const ReadFailed: Story = {
  args: {
    plugins: null,
    fault: "Could not read plugin settings.",
  },
};
