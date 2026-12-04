import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, userEvent, within } from "storybook/test";
import { wording } from "../../config.ts";
import {
  SecretsSectionView,
  type SecretGroup,
  type SecretsSectionViewProps,
} from "./secrets.view.tsx";

// Holds what the section asks its host to keep: which secret's key is being replaced.
function Host(args: SecretsSectionViewProps) {
  const [replacing, setReplacing] = useState(args.replacing);
  return (
    <SecretsSectionView
      {...args}
      replacing={replacing}
      onReplacing={(id) =>
        setReplacing(id === null ? null : { id, refused: null })
      }
    />
  );
}

// A key the person typed or connected, and whether it can be replaced with another.
const key = (replaceable: boolean) =>
  ({ replaceable, kind: "key", account: null, signedOut: false }) as const;

// The Shop project's sign-in to its hoster, which names the account it signed in to.
const signedIn = {
  id: "secret-hoster",
  label: "Hoster account",
  usedBy: { plugins: ["Renter"], host: "api.hoster.example" },
  replaceable: false,
  kind: "signedIn",
  account: "Acme team",
  signedOut: false,
} as const;

const groups: readonly SecretGroup[] = [
  {
    id: "workspace",
    project: null,
    secrets: [
      {
        id: "secret-exa",
        label: "Exa API key",
        usedBy: { plugins: ["Exa search"], host: "api.exa.ai" },
        ...key(true),
      },
      {
        id: "secret-firecrawl",
        label: "Firecrawl API key",
        usedBy: { plugins: ["Firecrawl scrape"], host: "api.firecrawl.dev" },
        ...key(true),
      },
    ],
  },
  {
    id: "project-habit-tracker",
    project: "Habit tracker",
    secrets: [
      {
        id: "secret-context7",
        label: "Context7 API key",
        usedBy: { plugins: ["Context7 docs"], host: "context7.com" },
        ...key(true),
      },
      {
        id: "secret-serpapi",
        label: "serpapi",
        usedBy: null,
        ...key(false),
      },
      {
        id: "secret-server",
        label: "Your server",
        usedBy: { plugins: ["Publish"], host: "203.0.113.5" },
        ...key(false),
      },
    ],
  },
  {
    id: "project-shop",
    project: "Shop",
    secrets: [
      signedIn,
      {
        id: "secret-hoster-server",
        label: "The key to the rented machine",
        usedBy: { plugins: ["Renter"], host: "203.0.113.7" },
        replaceable: false,
        kind: "provisioned",
        account: null,
        signedOut: false,
      },
    ],
  },
];

const meta = {
  title: "Screens/Settings/Secrets",
  component: SecretsSectionView,
  args: {
    loading: false,
    fault: null,
    groups,
    pending: null,
    replacing: null,
    onReplacing: fn(),
    onReplace: fn(),
    onRevoke: fn(),
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof SecretsSectionView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = {
  args: { groups: [] },
};

/** Until the secrets are read there is neither a row nor the empty state. */
export const Loading: Story = {
  args: { loading: true, groups: [] },
};

/** A later read failed; what the last one found stays under the banner. */
export const ReadFailed: Story = {
  args: { fault: "The server did not answer. Try again." },
};

/** Revoking the Firecrawl key is on its way to the hub, so every menu waits. */
export const Revoking: Story = {
  args: { pending: "secret-firecrawl" },
};

/** The Exa key's menu was opened and Replace picked, so a field takes its row. */
export const ReplaceForm: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.secrets.options("Exa API key"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: wording.secrets.replace }),
    );
  },
};

/** The new Exa key is on its way to the hub; the form stays until it is saved. */
export const ReplaceSaving: Story = {
  args: {
    pending: "secret-exa",
    replacing: { id: "secret-exa", refused: null },
  },
};

/** Exa refused the key that was tried, so the form stays open to try another. */
export const ReplaceRefused: Story = {
  args: {
    replacing: { id: "secret-exa", refused: "Refused this key." },
  },
};

/** A signed-in key names its account and is disconnected, which also signs out at the provider. */
export const DisconnectSignIn: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.secrets.options("Hoster account"),
      }),
    );
    const disconnect = await screen.findByRole("menuitem", {
      name: wording.secrets.disconnect,
    });
    await expect(
      screen.queryByRole("menuitem", { name: wording.secrets.replace }),
    ).toBeNull();
    await userEvent.click(disconnect);
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: wording.secrets.confirmDisconnect,
      }),
    );
    await expect(args.onRevoke).toHaveBeenCalledWith("secret-hoster");
  },
};

/** Revoking a key Builder made for a rented server says Builder can no longer publish there. */
export const RevokeRentedServerKey: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.secrets.options("The key to the rented machine"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: wording.secrets.revoke }),
    );
    await expect(
      await screen.findByRole("menuitem", {
        name: wording.secrets.confirmRevokeServer,
      }),
    ).toBeVisible();
  },
};

/** The provider stopped accepting a sign-in: it stays listed and says to sign in again. */
export const SignedOutAtProvider: Story = {
  args: {
    groups: [
      {
        id: "project-shop",
        project: "Shop",
        secrets: [{ ...signedIn, signedOut: true }],
      },
    ],
  },
};

/** A typed key's options menu, opened: it is replaced or revoked. */
export const KeyMenu: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.secrets.options("Exa API key"),
      }),
    );
    await screen.findByRole("menuitem", { name: wording.secrets.revoke });
  },
};

/** A signed-in key's options menu, opened: it is only disconnected, never replaced. */
export const SignInMenu: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.secrets.options("Hoster account"),
      }),
    );
    await screen.findByRole("menuitem", { name: wording.secrets.disconnect });
  },
};

/** Disconnect picked, which asks once more, since it also signs out at the provider. */
export const DisconnectConfirm: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.secrets.options("Hoster account"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: wording.secrets.disconnect }),
    );
    await screen.findByRole("menuitem", {
      name: wording.secrets.confirmDisconnect,
    });
  },
};
