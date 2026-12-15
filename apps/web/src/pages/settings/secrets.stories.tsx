import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn, screen, userEvent, within } from "storybook/test";
import type {
  SecretGroup,
  SecretsSectionViewProps,
  UserSecret,
} from "./secrets.types.ts";
import { SecretsSectionView } from "./secrets.view.tsx";

const initialUserSecrets: readonly UserSecret[] = [
  {
    id: "user-secret-stripe",
    name: "Stripe secret key",
    description: "Server-side checkout sessions for the storefront",
    allowedHost: "api.stripe.com",
    headerName: "Authorization",
    createdAt: "2026-12-10T14:20:00Z",
  },
  {
    id: "user-secret-resend",
    name: "Resend API key",
    description: "Transactional receipts and notifications",
    allowedHost: "api.resend.com",
    headerName: "X-Api-Key",
    createdAt: "2026-12-12T09:05:00Z",
  },
];

const pluginSecretGroups: readonly SecretGroup[] = [
  {
    id: "workspace",
    project: null,
    secrets: [
      {
        id: "secret-exa",
        label: "Exa API key",
        usedBy: { plugins: ["Exa search"], host: "api.exa.ai" },
        replaceable: true,
        kind: "key",
        account: null,
        signedOut: false,
      },
    ],
  },
  {
    id: "project-shop",
    project: "Shop",
    secrets: [
      {
        id: "secret-hoster",
        label: "Hoster account",
        usedBy: { plugins: ["Renter"], host: "api.hoster.example" },
        replaceable: false,
        kind: "signedIn",
        account: "Acme team",
        signedOut: false,
      },
    ],
  },
];

function Host(args: SecretsSectionViewProps) {
  const [replacing, setReplacing] = useState(args.replacing);
  const [items, setItems] = useState(args.userSecrets.items);

  return (
    <SecretsSectionView
      {...args}
      replacing={replacing}
      onReplacing={(id) =>
        setReplacing(id === null ? null : { id, refused: null })
      }
      userSecrets={{
        ...args.userSecrets,
        items,
        onAdd: async (input) => {
          const ok = await args.userSecrets.onAdd(input);
          if (ok) {
            setItems((current) => [
              ...current,
              {
                id: `user-secret-${String(current.length + 1)}`,
                name: input.name,
                description: input.description,
                allowedHost: input.allowedHost.trim() || null,
                headerName: input.headerName.trim() || "Authorization",
                createdAt: "2026-12-14T06:00:00Z",
              },
            ]);
          }
          return ok;
        },
        onDelete: (id) => {
          args.userSecrets.onDelete(id);
          setItems((current) => current.filter((item) => item.id !== id));
        },
      }}
    />
  );
}

const meta = {
  title: "Screens/Settings/Secrets",
  component: SecretsSectionView,
  args: {
    canManage: true,
    userSecrets: {
      loading: false,
      fault: null,
      items: initialUserSecrets,
      adding: false,
      addError: null,
      deletingId: null,
      onAdd: fn(async () => true),
      onClearAddError: fn(),
      onDelete: fn(),
    },
    loading: false,
    fault: null,
    groups: pluginSecretGroups,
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

export const Default: Story = { tags: ["visual"] };

export const Empty: Story = {
  args: {
    userSecrets: {
      loading: false,
      fault: null,
      items: [],
      adding: false,
      addError: null,
      deletingId: null,
      onAdd: fn(async () => true),
      onClearAddError: fn(),
      onDelete: fn(),
    },
    groups: [],
  },
};

export const AddSecretDialogOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Add secret" }));
    await screen.findByRole("dialog");
  },
};

export const MemberReadOnly: Story = {
  args: {
    canManage: false,
  },
};

export const Loading: Story = {
  args: {
    userSecrets: {
      loading: true,
      fault: null,
      items: [],
      adding: false,
      addError: null,
      deletingId: null,
      onAdd: fn(async () => true),
      onClearAddError: fn(),
      onDelete: fn(),
    },
    loading: true,
    groups: [],
  },
};
