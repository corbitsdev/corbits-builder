import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import type { PluginSettingIssue } from "@corbits-builder/schemas/plugin-settings";
import { wording } from "../../config.ts";
import {
  PluginSettingsView,
  type PluginField,
  type PluginGroup,
  type PluginListRow,
  type PluginSave,
} from "./plugin-settings.view.tsx";

const copy = wording.settings.plugins;

const BRIAN = reviewer("r1", "Brian Fox", "CTO", "brian@example.com");
const PRIYA = reviewer("r2", "Priya Nair", "Budget approver", "");
const REVIEWERS = [BRIAN, PRIYA];
const REFUSED_EMAIL: PluginSettingIssue[] = [
  { path: [1, "email"], kind: "email" },
];

/** A reviewer row; problems name the boxes that cannot be saved, by property. */
function reviewer(
  id: string,
  name: string,
  role: string,
  email: string,
  problems: Readonly<Record<string, string>> = {},
): PluginListRow {
  const problemOf = (property: string) => problems[property] ?? null;
  return {
    id,
    cells: [
      {
        property: "name",
        label: "Name",
        optional: false,
        text: name,
        problem: problemOf("name"),
      },
      {
        property: "role",
        label: "Role",
        optional: false,
        text: role,
        problem: problemOf("role"),
      },
      {
        property: "email",
        label: "Email",
        optional: true,
        text: email,
        problem: problemOf("email"),
      },
    ],
  };
}

function reviewers(
  rows: readonly PluginListRow[],
  problem: string | null,
): PluginField {
  return {
    key: "reviewers",
    label: "Reviewers",
    description: "Who signs off on the plan before the build starts.",
    problem,
    control: { kind: "list", rows },
  };
}

function approvals(
  enabled: boolean,
  save: PluginSave | null,
  field: PluginField,
  incomplete: boolean,
): PluginGroup {
  return {
    plugin: "approvals",
    label: "Stakeholder approvals",
    enabled,
    enabledProblem: null,
    save,
    incomplete,
    fields: [field],
  };
}

const meta = {
  title: "Screens/Settings/PluginSettings",
  component: PluginSettingsView,
  args: {
    plugins: [approvals(true, null, reviewers(REVIEWERS, null), false)],
    fault: null,
    onRetryRead: fn(),
    onToggle: fn(),
    onText: fn(),
    onRowText: fn(),
    onAddRow: fn(() => "r3"),
    onRemoveRow: fn(),
  },
} satisfies Meta<typeof PluginSettingsView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The switch, then the settings, with a list as a table of saved rows. */
export const Loaded: Story = {};

export const Loading: Story = { args: { plugins: null } };

export const Unreadable: Story = {
  args: { plugins: null, fault: "The hub could not be reached." },
};

/** Turned off, a plugin's settings stay editable. */
export const Off: Story = {
  args: {
    plugins: [approvals(false, null, reviewers(REVIEWERS, null), false)],
  },
};

/** A started row is edited in place, waits unsaved, and marks the required box still empty. */
export const ListEditing: Story = {
  args: {
    plugins: [
      approvals(
        true,
        null,
        reviewers(
          [
            BRIAN,
            PRIYA,
            reviewer("r3", "Dana Ortiz", "", "", { role: copy.required }),
          ],
          null,
        ),
        true,
      ),
    ],
  },
};

/** The hub refused a new value, so the box it names is marked with the reason in plain words. */
export const Refused: Story = {
  args: {
    plugins: [
      approvals(
        true,
        {
          state: "failed",
          rejected: { key: "reviewers", problems: REFUSED_EMAIL },
        },
        reviewers(
          [
            BRIAN,
            reviewer("r2", "Priya Nair", "Budget approver", "priya", {
              email: copy.email,
            }),
          ],
          null,
        ),
        false,
      ),
    ],
  },
};

/** A saved list the plugin no longer accepts is marked as a whole until an entry is changed. */
export const InvalidSaved: Story = {
  args: {
    plugins: [
      approvals(true, null, reviewers(REVIEWERS, copy.invalidList), false),
    ],
  },
};
