import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../../components/primitives.tsx";
import {
  SettingsInput,
  SettingsRow,
  SettingsRowValue,
} from "./settings-row.tsx";
import { SettingsGroup } from "./settings-section.tsx";

const meta = {
  title: "Components/Settings/SettingsRow",
  component: SettingsRow,
  args: {
    label: "Theme",
    hint: "How Builder looks on this device.",
    children: <SettingsInput aria-label="Theme" defaultValue="System" />,
  },
} satisfies Meta<typeof SettingsRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Row: Story = {};

export const Section: Story = {
  render: () => (
    <SettingsGroup
      title="Open source"
      lead="Builder is made with these projects."
    >
      <SettingsRow label="react" hint="Interface">
        <SettingsRowValue>
          MIT <a href="https://react.dev">License</a>
        </SettingsRowValue>
      </SettingsRow>
      <SettingsRow label="Model columns">
        <SettingsRowValue>
          <SettingsInput size="token" aria-label="Context window" />
          <SettingsInput size="token" aria-label="Max output" />
        </SettingsRowValue>
      </SettingsRow>
      <SettingsRow>
        <Button variant="outline" size="sm">
          Sign out
        </Button>
      </SettingsRow>
    </SettingsGroup>
  ),
};
