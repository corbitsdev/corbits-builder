import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { fn } from "storybook/test";
import { wording } from "../../../config.ts";
import type {
  AddProviderDialogViewProps,
  AddProviderStep,
} from "./add-provider-dialog.types.ts";
import { AddProviderDialogView } from "./add-provider-dialog.view.tsx";

const copy = wording.providers;

function Host(args: AddProviderDialogViewProps) {
  const [apiKey, setApiKey] = useState(args.apiKey);
  return (
    <AddProviderDialogView
      {...args}
      apiKey={apiKey}
      onApiKeyChange={setApiKey}
    />
  );
}

const pick: AddProviderStep = {
  kind: "pick",
  choices: [
    {
      id: "chatgpt",
      label: "ChatGPT",
      hint: "Your Plus or Pro plan",
      group: "login",
    },
    {
      id: "anthropic",
      label: "Anthropic",
      hint: "Claude models",
      group: "api_key",
    },
    { id: "openai", label: "OpenAI", hint: "GPT models", group: "api_key" },
    {
      id: "openrouter",
      label: "OpenRouter",
      hint: "Route across many models",
      group: "gateway",
    },
  ],
  chosenId: "anthropic",
  chosenLabel: "Anthropic",
  chosenKind: "api_key",
  onChoose: fn(),
};

const meta = {
  title: "Screens/Settings/AddProviderDialog",
  component: AddProviderDialogView,
  args: {
    open: true,
    onOpenChange: fn(),
    fault: null,
    step: pick,
    apiKey: "sk-ant-0000",
    onApiKeyChange: fn(),
    busy: false,
    ready: true,
    onSubmit: fn(),
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof AddProviderDialogView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const KeyPasted: Story = {};

/** The key is tried against the provider's model list, then saved; everything waits. */
export const SavingKey: Story = { args: { busy: true } };

function Refused(args: AddProviderDialogViewProps) {
  useEffect(() => {
    toast.error(copy.failed.refused);
  }, []);
  return <Host {...args} />;
}

/** The provider refused the key: a toast says so and the dialog keeps the key to correct. */
export const KeyRefused: Story = { render: (args) => <Refused {...args} /> };

/** Opened for one provider, as the model setup tiles do: no tiles, only its key. */
export const OneProvider: Story = {
  args: { step: { kind: "key", provider: "Anthropic" }, apiKey: "" },
};

export const CatalogFailed: Story = {
  args: {
    fault: "The server did not answer. Try again.",
    step: { ...pick, choices: [], chosenId: undefined, chosenLabel: undefined },
    apiKey: "",
    ready: false,
  },
};

/** A subscription sign-in is open in another window; it can be reopened or canceled. */
export const WaitingForSignIn: Story = {
  args: {
    step: {
      ...pick,
      chosenId: "chatgpt",
      chosenLabel: "ChatGPT",
      chosenKind: "login",
    },
    apiKey: "",
    busy: true,
    canCancel: true,
    onReopenSignIn: fn(),
  },
};

/** A gateway that signs in, with a key as the way around it. */
export const GatewayWithKeyFallback: Story = {
  args: {
    step: {
      ...pick,
      chosenId: "openrouter",
      chosenLabel: "OpenRouter",
      chosenKind: "login",
      oauthFallback: {
        hint: copy.oauthFallbackHint("OpenRouter"),
        actionLabel: copy.useApiKey,
        onUseApiKey: fn(),
      },
    },
    apiKey: "",
  },
};

/** The custom server form with a warning above it; Back returns to the tiles. */
export const EndpointWithNotice: Story = {
  args: {
    step: {
      kind: "endpoint",
      notice: copy.hfOAuthNotConfigured,
      form: {
        endpoint: {
          name: "Hugging Face",
          api: "openai-compatible",
          baseUrl: "https://router.huggingface.co/v1",
          apiKey: "",
          keyless: false,
        },
        onEndpointChange: fn(),
        apis: [
          {
            id: "openai-compatible",
            label: "OpenAI Chat Completions",
            path: copy.custom.apiPaths["openai-compatible"],
            tip: copy.custom.apiTips["openai-compatible"],
          },
        ],
        presets: [],
        keyAgain: false,
        firstModel: null,
        onFirstModelChange: fn(),
      },
      onBack: fn(),
    },
    apiKey: "",
    ready: false,
  },
};
