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
    fields: [],
  },
  {
    plugin: "designer",
    label: "Designer",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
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
    label: "Cloudflare publisher",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "digitalocean",
    label: "DigitalOcean publisher",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "search",
    label: "Search",
    description:
      "Keyless web search fallback for models without native search.",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "server",
    label: "Server publisher",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [],
  },
  {
    plugin: "stakeholder-approvals",
    label: "Stakeholder approvals",
    enabled: true,
    enabledProblem: null,
    save: null,
    incomplete: false,
    fields: [
      {
        key: "reviewers",
        label: "Saved reviewers",
        description:
          "Pick them in one click when you share an approval package in any project.",
        control: {
          kind: "list",
          rows: [
            {
              id: "row-1",
              cells: [
                {
                  property: "name",
                  label: "Name",
                  optional: false,
                  text: "Ada Park",
                  problem: null,
                },
                {
                  property: "persona",
                  label: "Persona",
                  optional: false,
                  text: "Product lead",
                  problem: null,
                },
                {
                  property: "email",
                  label: "Email",
                  optional: true,
                  text: "ada@example.com",
                  problem: null,
                },
                {
                  property: "goal",
                  label: "Goal",
                  optional: true,
                  text: "Approve scope and timeline",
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

export const Default: Story = { tags: ["visual"] };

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
    <PluginSettingsView {...args} plugins={plugins} onToggle={handleToggle} />
  );
}
