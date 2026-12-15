import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn, screen, userEvent, within } from "storybook/test";
import type {
  AddProviderStep,
  ProviderPickerChoice,
} from "./add-provider-dialog.types.ts";
import { AddProviderDialogView } from "./add-provider-dialog.view.tsx";
import type { EndpointFields, ModelFields } from "./custom-providers.types.ts";
import type {
  ProviderItem,
  ProvidersSectionViewProps,
  RoutingTierItem,
} from "./providers.types.ts";
import { ProvidersSectionView } from "./providers.view.tsx";

const providers: readonly ProviderItem[] = [
  {
    id: "chatgpt",
    label: "ChatGPT",
    hint: "Use your ChatGPT Plus or Pro subscription",
    kind: "login",
    status: "connected",
    source: null,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    hint: "Claude Sonnet and Opus models",
    kind: "api_key",
    status: "active",
    source: null,
  },
  {
    id: "openai",
    label: "OpenAI",
    hint: "GPT-5 and o-series models",
    kind: "api_key",
    status: "not_connected",
    source: null,
  },
  {
    id: "google",
    label: "Google",
    hint: "Gemini 2.5 Pro and Flash",
    kind: "api_key",
    status: "connected",
    source: "Provided by server",
  },
  {
    id: "xai",
    label: "xAI",
    hint: "Grok models",
    kind: "api_key",
    status: "refused",
    source: null,
  },
];

const ROUTES_BY_PROFILE: Readonly<Record<string, readonly RoutingTierItem[]>> =
  {
    "anthropic-balanced": [
      {
        id: "high",
        tierLabel: "Strong",
        roles: ["Coordinator"],
        effort: "High",
        providerId: "anthropic",
        providerLabel: "Anthropic",
      },
      {
        id: "medium",
        tierLabel: "Balanced",
        roles: ["Builder", "Writer"],
        effort: "Medium",
        providerId: "anthropic",
        providerLabel: "Anthropic",
      },
      {
        id: "low",
        tierLabel: "Fast",
        roles: ["Helper"],
        effort: "Low",
        providerId: "google",
        providerLabel: "Google",
      },
    ],
    "chatgpt-default": [
      {
        id: "high",
        tierLabel: "Strong",
        roles: ["Coordinator"],
        effort: "High",
        providerId: "chatgpt",
        providerLabel: "ChatGPT",
      },
      {
        id: "medium",
        tierLabel: "Balanced",
        roles: ["Builder"],
        effort: "Medium",
        providerId: "chatgpt",
        providerLabel: "ChatGPT",
      },
      {
        id: "low",
        tierLabel: "Fast",
        roles: ["Helper"],
        effort: null,
        providerId: "google",
        providerLabel: "Google",
      },
    ],
    "google-fast": [
      {
        id: "high",
        tierLabel: "Strong",
        roles: ["Coordinator"],
        effort: "High",
        providerId: "google",
        providerLabel: "Google",
      },
      {
        id: "medium",
        tierLabel: "Balanced",
        roles: ["Builder"],
        effort: "Medium",
        providerId: "google",
        providerLabel: "Google",
      },
    ],
  };

const PICKER_CHOICES: readonly ProviderPickerChoice[] = [
  {
    id: "chatgpt",
    label: "ChatGPT",
    hint: "Use your ChatGPT Plus or Pro subscription",
    group: "login",
  },
  {
    id: "openai",
    label: "OpenAI",
    hint: "GPT-5 and o-series models",
    group: "api_key",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    hint: "Claude Sonnet and Opus models",
    group: "api_key",
  },
  {
    id: "google",
    label: "Google",
    hint: "Gemini 2.5 Pro and Flash",
    group: "api_key",
  },
  { id: "xai", label: "xAI", hint: "Grok models", group: "api_key" },
  {
    id: "openrouter",
    label: "OpenRouter",
    hint: "Route across 200+ models with one click or an API key",
    group: "gateway",
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    hint: "Open-weight models on the Hugging Face Inference Router",
    group: "gateway",
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    hint: "Fast serverless inference for open-weight models",
    group: "gateway",
  },
  {
    id: "opencode-go",
    label: "OpenCode Go",
    hint: "OpenCode Go hosted coding models",
    group: "gateway",
  },
  {
    id: "opencode-zen",
    label: "OpenCode Zen",
    hint: "OpenCode Zen curated model gateway",
    group: "gateway",
  },
  {
    id: "preset-deepseek",
    label: "DeepSeek",
    hint: "DeepSeek Chat and Reasoner models",
    group: "gateway",
  },
  {
    id: "preset-nebius",
    label: "Nebius / Qwen",
    hint: "Hosted Qwen, Llama, and open-weight models",
    group: "gateway",
  },
  {
    id: "preset-ollama",
    label: "Ollama / Local",
    hint: "Local models running on this machine",
    group: "gateway",
  },
  {
    id: "custom-endpoint",
    label: "Custom URL / OpenAI-Compatible",
    hint: "Your own server, on the API it speaks.",
    group: "gateway",
  },
];

const STORY_GATEWAY_PREFILLS: Readonly<
  Record<string, Partial<EndpointFields>>
> = {
  "custom-endpoint": {},
  fireworks: {
    name: "Fireworks AI",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    api: "openai-compatible",
    keyless: false,
  },
  "opencode-go": {
    name: "OpenCode Go",
    baseUrl: "https://opencode.ai/zen/go/v1",
    api: "openai-compatible",
    keyless: false,
  },
  "opencode-zen": {
    name: "OpenCode Zen",
    baseUrl: "https://opencode.ai/zen/v1",
    api: "openai-compatible",
    keyless: false,
  },
  "preset-deepseek": {
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    api: "openai-compatible",
    keyless: false,
  },
  "preset-nebius": {
    name: "Nebius",
    baseUrl: "https://api.studio.nebius.com/v1",
    api: "openai-compatible",
    keyless: false,
  },
  "preset-ollama": {
    name: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    api: "openai-compatible",
    keyless: true,
  },
};

const STORY_APIS = [
  {
    id: "openai-compatible",
    label: "OpenAI-compatible",
    path: "/v1/chat/completions",
    tip: "OpenAI's chat format.",
  },
  {
    id: "openai-responses",
    label: "OpenAI Responses",
    path: "/v1/responses",
    tip: "OpenAI's Responses format.",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    path: "/v1/messages",
    tip: "Anthropic's Messages format.",
  },
] as const;

const BLANK_ENDPOINT: EndpointFields = {
  name: "",
  api: "openai-compatible",
  baseUrl: "",
  apiKey: "",
  keyless: false,
};
const BLANK_MODEL: ModelFields = {
  id: "",
  label: "",
  contextWindow: "",
  maxOutputTokens: "",
  efforts: [],
  presetId: "",
};

function StoryAddDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [chosenId, setChosenId] = useState("anthropic");
  const [apiKey, setApiKey] = useState("");
  const [endpoint, setEndpoint] = useState<EndpointFields>(BLANK_ENDPOINT);
  const [firstModel, setFirstModel] = useState<ModelFields>(BLANK_MODEL);

  const isOAuthGateway =
    chosenId === "openrouter" || chosenId === "huggingface";
  const isCustomStep = chosenId in STORY_GATEWAY_PREFILLS;
  const chosenChoice = PICKER_CHOICES.find((choice) => choice.id === chosenId);
  const handleChoose = (id: string) => {
    if (id !== chosenId) setApiKey("");
    const prefill = STORY_GATEWAY_PREFILLS[id];
    if (prefill !== undefined) {
      setEndpoint({ ...BLANK_ENDPOINT, ...prefill });
      setFirstModel(BLANK_MODEL);
    }
    setChosenId(id);
  };

  const step: AddProviderStep = isCustomStep
    ? {
        kind: "endpoint",
        form: {
          endpoint,
          onEndpointChange: setEndpoint,
          apis: STORY_APIS,
          presets: [],
          keyAgain: false,
          firstModel,
          onFirstModelChange: setFirstModel,
        },
        onBack: () => setChosenId("anthropic"),
      }
    : {
        kind: "pick",
        choices: PICKER_CHOICES,
        chosenId,
        chosenLabel: chosenChoice?.label,
        chosenKind:
          chosenId === "chatgpt" || isOAuthGateway ? "login" : "api_key",
        oauthFallback: isOAuthGateway
          ? {
              hint:
                chosenId === "huggingface"
                  ? "Or connect Hugging Face with an API token."
                  : "Or connect OpenRouter with an API key.",
              actionLabel:
                chosenId === "huggingface" ? "Use API token" : "Use API key",
              onUseApiKey: () => setChosenId("custom-endpoint"),
            }
          : undefined,
        onChoose: handleChoose,
      };

  const ready = isCustomStep
    ? endpoint.name.trim().length > 0 &&
      endpoint.baseUrl.trim().length > 0 &&
      (endpoint.keyless || endpoint.apiKey.trim().length > 0) &&
      firstModel.id.trim().length > 0
    : chosenId === "chatgpt" || isOAuthGateway || apiKey.trim().length > 0;

  return (
    <AddProviderDialogView
      open={open}
      onOpenChange={onOpenChange}
      fault={null}
      step={step}
      apiKey={apiKey}
      onApiKeyChange={setApiKey}
      busy={false}
      ready={ready}
      onSubmit={() => onOpenChange(false)}
    />
  );
}

function Host(args: ProvidersSectionViewProps) {
  const [activeId, setActiveId] = useState(args.activeModel?.activeId ?? null);
  const [routingOpen, setRoutingOpen] = useState(args.routingOpen);
  const [addOpen, setAddOpen] = useState(false);

  const activeModel =
    args.activeModel === null
      ? null
      : {
          ...args.activeModel,
          activeId,
          routes:
            (activeId ? ROUTES_BY_PROFILE[activeId] : undefined) ??
            args.activeModel.routes,
          onSelect: (id: string) => {
            setActiveId(id);
            args.activeModel?.onSelect(id);
          },
        };

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: 24 }}>
      <ProvidersSectionView
        {...args}
        activeModel={activeModel}
        routingOpen={routingOpen}
        onRoutingOpenChange={setRoutingOpen}
        onAddProvider={() => {
          setAddOpen(true);
          args.onAddProvider();
        }}
        addDialog={<StoryAddDialog open={addOpen} onOpenChange={setAddOpen} />}
      />
    </div>
  );
}

const meta = {
  title: "Screens/Settings/Models",
  component: ProvidersSectionView,
  args: {
    loading: false,
    fault: null,
    providers,
    signingIn: null,
    onSignIn: fn(),
    onConnectProvider: fn(),
    onAddProvider: fn(),
    customEndpoints: [],
    canAddCustom: true,
    onAddCustom: fn(),
    addDialog: null,
    activeModel: {
      activeId: "anthropic-balanced",
      activeLabel: "Claude Sonnet",
      activeHint: "Used for new projects and coordinator replies",
      options: [
        { id: "anthropic-balanced", label: "Claude Sonnet (Anthropic)" },
        { id: "chatgpt-default", label: "GPT-5 (ChatGPT)" },
        { id: "google-fast", label: "Gemini Flash (Google)" },
      ],
      routes: ROUTES_BY_PROFILE["anthropic-balanced"] ?? [],
      notice: null,
      fault: null,
      onSelect: fn(),
    },
    routingOpen: false,
    onRoutingOpenChange: fn(),
    profiles: (
      <p style={{ margin: 0 }}>Configuration profile editor renders here.</p>
    ),
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof ProvidersSectionView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { tags: ["visual"] };

export const NoneConnected: Story = {
  tags: ["visual"],
  args: {
    activeModel: null,
    providers: providers.map((item) => ({
      ...item,
      status: "not_connected",
      source: null,
    })),
  },
};

export const SigningIn: Story = {
  args: {
    signingIn: "chatgpt",
  },
};

export const ReadFailed: Story = {
  args: {
    fault: "Could not read provider connections. Try again.",
  },
};

export const AddProviderDialogOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Add provider" }));
    await screen.findByRole("dialog");
  },
};
