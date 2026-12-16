import type { Tier } from "@corbits-builder/schemas/models";
import { forCount, productName } from "./shared.ts";

const TIER_LABELS: Record<Tier, string> = {
  low: "Fast",
  medium: "Balanced",
  high: "Strong",
  max: "Best",
};

const INVITATION_REFUSALS: Record<string, string> = {
  invitation_delegation_refused:
    "You can only invite someone to a role whose access you hold yourself.",
  invitation_management_refused:
    "Your role does not let you manage invitations.",
  invitation_role_too_large:
    "That role has too many permissions to offer by invitation.",
  invitation_role_not_found: "That role no longer exists. Pick another.",
  invalid_invitation: "Enter a valid email address and pick a role.",
  human_session_required: "Sign in again to invite collaborators.",
};

export const settingsWording = {
  secrets: {
    lead: `API keys, tokens, and plugin credentials stored encrypted in your workspace. Values are never exposed to ${productName}.`,
    none: "No secrets saved",
    noneHint:
      "Add an API key or token for live apps, or connect a plugin credential.",
    loading: "Reading your secrets…",
    workspace: "Workspace",
    workspaceNote: "Every project",
    projectNote: "This project only",
    usedBy: (plugins: readonly string[]) => `Used by ${plugins.join(", ")}`,
    unused: "No plugin uses it",
    options: (label: string) => `Options for ${label}`,
    replace: "Replace",
    revoke: "Revoke…",
    confirmRevoke: "Yes, revoke it",
    confirmRevokeServer: `Yes, revoke it: ${productName} can no longer reach its server`,
    disconnect: "Disconnect…",
    confirmDisconnect: "Yes, sign out at the provider",
    signedInAs: (account: string) => `Signed in as ${account}`,
    signedOut:
      "Signed out at the provider: sign in again where the plugin asks",
    providerMayHold:
      "Disconnected. The provider may still hold the sign-in: remove it in your account there.",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    secretTip: "Stored encrypted and never shown again after saving.",
    aboutSecret: (label: string) => `About ${label}`,
    refused: (_code: string) =>
      "Could not save that key—try again or report this issue.",
    notRevoked: (_code: string) =>
      "Could not revoke that key—try again or report this issue.",
    allowedHostHint:
      "Enter the hostname that can receive requests using this secret.",
    invalidAllowedHost:
      "Enter a valid hostname without a path or credentials, such as api.openai.com.",
    noHostConfigured: "No host configured",
    memberReadOnly: "Only workspace owners and admins can change app secrets.",
  },
  providers: {
    section: "Models",
    lead: "Where the models come from. Keys are kept encrypted and never shown again.",
    configuration: "Manage profiles",
    tiersHeading: "Tiers",
    autoOptimizeHint: `${productName} automatically optimizes models for each tier.`,
    add: "Add provider",
    connect: "Connect an AI model",
    none: "Connect an AI model to get started",
    noneHint: `${productName} needs an AI model before starting a project.`,
    addLater: "You can add one later in Settings → Models.",
    activeModel: "Active model",
    activeModelLead:
      "Used for new projects. Connecting a provider activates its default automatically.",
    activeProfile: "Default profile",
    chooseProfile: "Pick a profile…",
    customize: "Customize models",
    hideCustomize: "Hide model settings",
    login: (label: string) => `Sign in with ${label} (subscription)`,
    loginConnection: (label: string) => `${productName} ${label} sign-in`,
    loginUnsupported: (label: string) =>
      `${productName} cannot sign in to ${label} yet.`,
    signIn: "Sign in",
    signInWith: (label: string) => `Sign in with ${label}`,
    signInAgain: "Sign in again",
    waiting: "Waiting for sign-in…",
    reopenSignIn: "Reopen sign-in",
    reopenSignInHint: "Closed the sign-in window or popup blocked?",
    timedOut: "The sign-in timed out.",
    loginResponseInvalid:
      "The server returned an unexpected sign-in response. Try again.",
    providerResponseInvalid:
      "The server returned an unexpected response while saving the provider. Try again.",
    oauthFallbackHint: (label: string) =>
      `Or connect ${label} with an API key.`,
    oauthTokenFallbackHint: (label: string) =>
      `Or connect ${label} with an API token.`,
    useApiKey: "Use API key",
    useApiToken: "Use API token",
    hfOAuthNotConfigured:
      "Hugging Face sign-in is not configured on this server. Paste a Hugging Face API token below to connect.",
    notConnected: "Not connected",
    loginGroup: "Connect with a subscription",
    apiKeyGroup: "Connect providers via API key",
    pickerGroups: {
      login: "Subscriptions",
      api_key: "API Key Providers",
      gateway: "Self-Hosted & Gateways",
    },
    searchPlaceholder: "Search providers…",
    searchEmpty: (query: string) => `No providers match "${query}".`,
    dialogTitle: "Add a model provider",
    dialogLead:
      "Pick a provider, paste its key, and test it. It is saved once the test passes.",
    connectOne: (label: string) => `Connect ${label}`,
    keyLead: "Paste its API key and test it. It is saved once the test passes.",
    provider: "Provider",
    baseUrl: "Base URL",
    key: "API key",
    keyFor: (label: string) => `${label} API key`,
    keyless: "Keyless",
    keylessHint: `For servers that need no API key; ${productName} sends a placeholder.`,
    custom: {
      tile: "Custom server",
      modelsUnreadable:
        "This provider's models could not be read, so nothing was saved.",
      tileHint: "Your own server, on the API it speaks.",
      baseUrlPlaceholder: "https://example.com/v1",
      addTitle: "Add a custom server",
      addLead: "Connect your own server. It is saved once the test passes.",
      name: "Name",
      api: "API type",
      apiLead: "Pick the API your server speaks.",
      apiPaths: {
        "openai-compatible": "/v1/chat/completions",
        "openai-responses": "/v1/responses",
        anthropic: "/v1/messages",
      },
      apiTips: {
        "openai-compatible":
          "OpenAI's chat format. vLLM, Ollama, LM Studio, llama.cpp and most hosted servers use it.",
        "openai-responses":
          "OpenAI's newer Responses format. OpenAI and a few servers that copy it use it.",
        anthropic:
          "Anthropic's Messages format. Anthropic and servers that copy it use it.",
      },
      tips: {
        name: `What this server is called in ${productName}.`,
        api: "The request format your server understands.",
        baseUrl: "The address requests go to, usually ending in /v1.",
        key: "The key your server asks for. Kept encrypted and never shown again.",
        modelId: "The exact model name your server expects.",
        modelName:
          "The name shown for the model. Leave it empty to show the model ID.",
        contextWindow:
          "How much text the model can read at once. Optional — leave blank for provider default.",
        maxOutputTokens:
          "The most text it writes in one reply. Optional — leave blank for provider default. Must be less than the context window when both are set.",
        modelPreset:
          "Fill in context window, output cap, and reasoning levels from a known model. You can still edit any value.",
        reasoningEffort:
          "Optional reasoning levels your model supports. Leave empty if it does not use reasoning effort.",
      },
      about: (label: string) => `About ${label}`,
      models: "Models",
      modelCount: (count: number) =>
        forCount(count, "1 model", `${count} models`),
      duplicateIds: "Each model needs its own model ID.",
      modelId: "Model ID",
      modelField: (model: string, field: string) => `${model} ${field}`,
      modelName: "Name",
      modelPreset: "Model preset",
      presetDefault: "Provider default (no limit)",
      presetCustom: "Custom limits",
      reasoningEffort: "Reasoning / Effort",
      effortLabels: {
        low: "Low",
        medium: "Medium",
        high: "High",
        max: "Max",
      },
      optional: "Optional",
      optionalDefault: "Optional — leave blank for provider default",
      contextWindow: "Context window",
      maxOutputTokens: "Output cap",
      addModel: "Add model",
      removeModel: (id: string) => `Remove ${id}`,
      keyAgain: "A new API type or base URL needs its key again, or Keyless.",
      editTitle: (label: string) => `Edit ${label}`,
      editLead:
        "Change its name or connection. A new API type, base URL or key is tested before it is saved.",
      options: (label: string) => `Options for ${label}`,
      edit: "Edit",
      remove: "Remove…",
      confirmRemove: "Yes, remove it",
      back: "Back",
      save: "Save",
      saving: "Saving…",
      savedState: "Saved",
      failedState: "Not saved",
      saved: (label: string) => `${label} saved`,
      removed: (label: string) => `${label} removed`,
    },
    test: "Test connection",
    testing: "Testing…",
    saved: (label: string) => `${label} connected`,
    status: {
      connected: "Connected",
      refused: "Key refused",
      unavailable: "Not reachable",
      unconfigured: "No key",
    },
    failed: {
      refused: "The provider refused this key. Check it and try again.",
      unavailable:
        "The provider did not answer with a model list. Check the URL and try again.",
      unconfigured: "The provider did not accept this key.",
    },
  },
  profiles: {
    section: "Profiles",
    lead: "Choose your AI model and effort level for each tier. Every project keeps the AI model setup it started with.",
    newProfile: "New profile",
    editProfile: "Edit profile",
    editorLead: "Pick the provider, model and effort for each level.",
    startFrom: "Start from",
    blank: "Blank",
    copyName: (label: string) => `${label} copy`,
    name: "Name",
    choose: "Pick…",
    save: "Save profile",
    yours: "Made by you.",
    active: "Active",
    use: "Use",
    edit: "Edit",
    delete: "Delete",
    detail: (label: string) => `What ${label} runs`,
    show: "Details",
    tier: (id: Tier) => TIER_LABELS[id],
    usedBy: (roles: readonly string[]) => {
      if (roles.length === 0) return "Nothing runs on this model right now.";
      return `${roles.join(" and ")} ${roles.length === 1 ? "does" : "do"} the work on this model.`;
    },
    binding: (
      model: string,
      provider: string | null,
      effort: string | null,
    ) => {
      if (effort === null) {
        if (!provider) return model;
        return `${model} on ${provider}`;
      }
      if (!provider) return `${model}, ${effort.toLowerCase()} effort`;
      return `${model} on ${provider}, ${effort.toLowerCase()} effort`;
    },
    effortOption: (effort: string) => `${effort} effort`,
    unavailable:
      "Its provider is not connected, so a project cannot start on it.",
    unavailableOption: (label: string) => `${label} (not connected)`,
    provider: (tier: string) => `${tier} provider`,
    model: (tier: string) => `${tier} model`,
    effort: (tier: string) => `${tier} effort`,
    pick: "Model profile",
    replaceDefault: (name: string) =>
      `Do you want to make this your new default profile? It will replace ${name}.`,
    removedElsewhere:
      "This profile was deleted elsewhere. Close the editor or create a new profile.",
  },
  settings: {
    title: "Settings",
    back: "Back",
    backTo: (place: string) => `Back to ${place}`,
    backKey: "Esc",
    sections: "Settings sections",
    tab: {
      providers: "Models",
      preferences: "Preferences",
      plugins: "Plugins",
      collaborators: "Collaborators",
      secrets: "Secrets",
      account: "Account",
      about: "About",
    },
    about: {
      section: `About ${productName}`,
      lead: "Describe what you want built, changed, or written.",
      version: "Version",
      versionHint: "Include this when reporting issues.",
      copyVersion: "Copy version",
      copied: "Copied",
      copyVersionFailed: "Could not copy. Copy the version above manually.",
      feedback: "Technical feedback",
      feedbackLabel: "Diagnostics",
      feedbackHint:
        "Copy this summary and include what you expected and what happened.",
      copyDiagnostics: "Copy diagnostics",
      copyDiagnosticsFailed: "Could not copy. Copy the summary above manually.",
      openSource: "Open source",
      openSourceLabel: "Third-party notices",
      openSourceLead:
        "Licenses and notices for open-source packages used by Builder.",
      openSourceLink: "THIRD_PARTY_NOTICES.md",
    },
    preferences: {
      saving: "Saving…",
      saved: "Saved",
      failed: "Not saved",
    },
    plugins: {
      loading: "Reading plugin settings…",
      readFailed: "Plugin settings could not be read. Try again.",
      enabled: "Enabled",
      switchName: (plugin: string, setting: string) => `${plugin}: ${setting}`,
      optional: (label: string) => `${label} (optional)`,
      add: "Add",
      addTo: (list: string) => `Add to ${list}`,
      remove: "Remove",
      removeRow: (row: string) => `Remove ${row}`,
      row: (position: number) => `Row ${String(position)}`,
      invalid: "No longer accepted. Change it.",
      invalidList: "An entry is no longer accepted",
      notAccepted: "Not accepted. Change it.",
      required: "Required",
      email: "Enter an email address",
      incomplete: "Not saved until each row is filled in",
    },
    appearance: {
      section: "Appearance",
      lead: "Saved in this browser",
      theme: "Theme",
      themeHint: `How ${productName} looks in this browser.`,
      themes: { light: "Light", system: "System", dark: "Dark" },
    },
    account: {
      section: "Account",
      name: "Name",
      email: "Email",
      session: "Session",
      signedOut: "You are not signed in.",
    },
    collaborators: {
      title: "Collaborators",
      lead: "Who works in this workspace, and what they may do.",
      member: "Member",
      roles: "Workspace roles",
      rolesHint: "What an invitation can grant.",
      noRoles: "None defined yet.",
      invite: "Invite a collaborator",
      inviteHint: "They appear here once they accept their link.",
      email: "Their email",
      emailPlaceholder: "name@example.com",
      role: "Role",
      chooseRole: "Choose a role…",
      inviteAction: "Invite",
      inviting: "Inviting…",
      nothingToInvite: "Create a workspace role before inviting collaborators.",
      open: "Open invitations",
      openHint: "Each is a link the invited person accepts from.",
      pending: "pending",
      daysLeft: (days: number) =>
        `${String(days)} day${days === 1 ? "" : "s"} left`,
      expired: "expired",
      invited: (email: string, link: string, emailed: boolean) =>
        `Invitation created for ${email}. Their link: ${link}${emailed ? " — an email was sent." : " — email delivery is not configured; share the link yourself."}`,
      revoke: "Revoke",
      directoryNote:
        "A full member directory is not part of this workspace yet, so only you and open invitations are shown.",
      refused: INVITATION_REFUSALS,
      failed: "That did not go through. Try again.",
    },
  },
  invitation: {
    title: "You're invited",
    opening: "Opening the invitation…",
    unreadable: "This invitation link is no longer valid.",
    askAgain: "Ask your teammate for a fresh link, or report this issue.",
    invitedBy: "Invited by",
    workspace: "Workspace",
    role: "Role",
    email: "Email",
    stateLabel: "State",
    state: {
      pending: "Pending",
      activated: "Accepted",
      expired: "Expired",
      revoked: "Revoked",
    },
    closed: (state: string) =>
      `This invitation is ${state}. Ask the person who invited you for a new one.`,
    signInFirst: "Sign in first",
    signInLead:
      "Accepting needs an account. Sign in or create one, then come back to this link.",
    accept: "Accept the invitation",
    accepting: "Accepting…",
    welcome: "Welcome in",
    member: (role: string | null) =>
      `You are now a member of this workspace${role === null ? "" : ` with the ${role} role`}.`,
    openProjects: "Go to your projects",
  },
} as const;
