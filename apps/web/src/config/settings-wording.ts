import type { Tier } from "@corbits-builder/schemas/models";
import { forCount, productName, sandboxModes } from "./shared.ts";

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
    add: "Add secret",
    addLead: `Store an encrypted API key or token that ${productName} can proxy for approved live apps.`,
    nameColumn: "Name",
    tagColumn: "Tag",
    scopeColumn: "Host or scope",
    actionsColumn: "Actions",
    appTag: "App",
    header: (name: string) => `Header: ${name}`,
    project: (name: string) => `Project: ${name}`,
    delete: "Delete…",
    confirmDelete: "Yes, delete it",
    fields: {
      name: { label: "Name", placeholder: "What you call this key" },
      description: {
        label: "Description",
        placeholder: "What it is for",
        tip: `What this secret is for, so you and ${productName} can recognize it without seeing its value.`,
      },
      allowedHost: {
        label: "Allowed host",
        placeholder: "A hostname, without a path",
        tip: "Requests are locked to this host, so the secret can never be sent elsewhere.",
      },
      headerName: {
        label: "Header name",
        tip: "The HTTP header the secret goes in on each request. Authorization unless you name another.",
      },
      value: "Secret value",
    },
  },
  providers: {
    lead: "Where the models come from. Keys are kept encrypted and never shown again.",
    configuration: "Manage profiles",
    tiersHeading: "Tiers",
    autoOptimizeHint: `${productName} automatically optimizes models for each tier.`,
    add: "Add provider",
    updateKey: "Update key",
    providersHeading: "Providers",
    routingMap: "Model routing map",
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
      api_key: "API key providers",
      gateway: "Self-hosted and gateways",
    },
    // A provider tile's tag: how it connects, by the catalog's kind.
    kindTags: {
      login: "Subscription",
      api_key: "API key",
      custom: "URL",
    },
    searchPlaceholder: "Search providers…",
    clearSearch: "Clear search",
    searchEmpty: (query: string) => `No providers match "${query}".`,
    dialogTitle: "Add a model provider",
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
      connection: "Connection",
      model: "Model",
      limits: "Limits and reasoning",
      limitsInvalid: "The output cap must be smaller than the context window.",
      name: "Name",
      namePlaceholder: "What to call this server",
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
      modelIdPlaceholder: "As your server names it",
      displayName: "Display name",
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
    options: (label: string) => `Options for ${label}`,
    edit: "Edit",
    delete: "Delete…",
    confirmDelete: "Yes, delete it",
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
      lead: "Describe what you want built, changed, or written.",
      version: "Version",
      versionHint: "Include this when reporting issues.",
      feedback: "Technical feedback",
      feedbackLabel: "Diagnostics",
      feedbackHint:
        "Download supplemental information for a bug report or technical feedback",
      openSource: "Open source",
      openSourceLabel: "Third-party notices",
      openSourceLead:
        "Licenses and notices for open-source packages used by Builder.",
      openSourceLink: "THIRD_PARTY_NOTICES.md",
    },
    projectPreferences: {
      title: "Projects",
      loading: "Reading your project settings…",
      readFailed: "Your project settings could not be read. Try again.",
      saveFailed: "Your project settings could not be saved. Try again.",
      changedElsewhere:
        "Your project settings changed elsewhere. Showing the latest saved values.",
      root: "Projects folder",
      rootHint: `${productName} makes each new project's folder in it.`,
      sandbox: "Sandbox",
      sandboxHints: {
        sandbox: "The default for new projects.",
        none: sandboxModes.unrestrictedWarning,
      },
      sandboxModes: sandboxModes.labels,
    },
    preferences: {
      saving: "Saving…",
      saved: "Saved",
      failed: "Not saved",
      talk: `How ${productName} talks to you`,
      talkLead: `Choose the voice and level of detail ${productName} uses in replies.`,
      loading: "Reading your preferences…",
      checkIns: "Check-ins",
      checkInsLead: `Decide when ${productName} should pause and ask before moving forward.`,
      examplePrompt: "Example prompt:",
      about: (label: string) => `About ${label}`,
      on: "On",
      off: "Off",
      tone: {
        label: "Tone",
        prompt: "Add a login page.",
        options: {
          warm: "Friendly",
          direct: "Direct",
          playful: "Playful",
          formal: "Formal",
        },
        samples: {
          warm: "Sure thing—your login page is ready to test.",
          direct: "Added /login.",
          playful: "Login gate is up—ready to roll.",
          formal: "The login page has been implemented for review.",
        },
      },
      length: {
        label: "Reply length",
        prompt: "Add a menu page.",
        options: { terse: "Short", balanced: "Balanced", detailed: "Detailed" },
        samples: {
          terse: "Menu page is ready to preview.",
          balanced:
            "Built the menu page with prices and cart totals. Ready to preview.",
          detailed:
            "Built the menu page with categories, item cards, cart totals, and mobile layout. Next we can add checkout.",
        },
      },
      technical: {
        label: "Technical detail",
        prompt: "Save orders between reloads.",
        options: {
          plain: "Plain English",
          mixed: "Mix of both",
          technical: "Engineering terms",
        },
        samples: {
          plain: "Orders now stay saved when you refresh.",
          mixed: "Orders save to a local database so they survive refreshes.",
          technical: "Added SQLite persistence via Drizzle in server/db.ts.",
        },
      },
      questions: {
        label: "Questions",
        prompt: "Build a weather app.",
        options: {
          every_decision: "Every decision",
          essentials: "Only essentials",
          decide_for_me: "Decide for me",
        },
        samples: {
          every_decision: `${productName} asks about each choice that shapes the app before planning it.`,
          essentials: `${productName} asks only what it cannot reasonably decide.`,
          decide_for_me: `${productName} asks nothing and lists its choices for you to correct.`,
        },
      },
      askBeforeDesign: {
        label: "Ask before starting design work",
        prompt: "Design a bakery site.",
        on: `${productName} asks for approval before starting design work.`,
        off: `${productName} starts design work without asking first.`,
      },
      askBeforeBuild: {
        label: "Ask before starting a build",
        prompt: "Build an invoice tracker.",
        on: `${productName} asks for approval before starting a build.`,
        off: `${productName} starts building without asking first.`,
      },
      notifications: {
        title: "Notifications",
        send: "Send notifications",
        choices: {
          needed: `When ${productName} needs me`,
          finished: `When ${productName} needs me or finishes`,
          never: "Never",
        },
        browserHints: {
          unasked: `Your browser must allow notifications from ${productName}.`,
          blocked: `Your browser blocks notifications from ${productName}. Allow them in its settings for this page.`,
          unsupported: `This browser cannot show notifications from ${productName}.`,
        },
        allow: "Allow",
        afterQuit: "Keep working after I quit",
        // Only the macOS app has the choice, so this is its key.
        quitKey: "⌘Q",
        afterQuitHints: {
          ask: `${productName} asks the first time I quit.`,
          keep: `Find ${productName} in the menu bar.`,
          quit: "Quitting stops all work.",
        },
      },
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
      none: "No plugins installed",
      noneHint: "Installed plugins appear here.",
      noSettings: "No additional settings",
      issues: (count: number) =>
        forCount(count, "1 issue", `${String(count)} issues`),
      on: "On",
      off: "Off",
      items: (count: number) =>
        forCount(count, "1 item", `${String(count)} items`),
      settingCount: (count: number) =>
        forCount(count, "1 setting", `${String(count)} settings`),
      pluginColumn: "Plugin",
      statusColumn: "Status",
      configurationColumn: "Configuration",
      configure: "Configure",
      configureOne: (plugin: string) => `Configure ${plugin}`,
      dialogLead:
        "Configure settings for this plugin. Changes save automatically.",
      done: "Done",
      about: (label: string) => `About ${label}`,
    },
    appearance: {
      section: "Appearance",
      theme: "Theme",
      themeHint: `Pick a look for ${productName}.`,
      themes: { light: "Light", system: "System", dark: "Dark" },
      appIcon: "App icon",
      appIconHint: `Pick the icon ${productName} shows in the Dock.`,
      appIcons: {
        blueprint: "Blueprint",
        whiteout: "Whiteout",
        wireframe: "Wireframe",
      },
      pointerCursors: "Use pointer cursors",
      pointerCursorsHint:
        "Change the cursor to a pointer when hovering over interactive elements.",
    },
    account: {
      name: "Name",
      email: "Email",
      session: "Session",
      signedOut: "You are not signed in.",
    },
    collaborators: {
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
