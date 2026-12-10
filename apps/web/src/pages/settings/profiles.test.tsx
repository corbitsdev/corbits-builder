import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createProductApiClient } from "@corbits-builder/client";
import type {
  ModelCatalog,
  ModelChoice,
  Tiers,
} from "@corbits-builder/schemas/models";
import type {
  SettingsConflict,
  SettingsReceipt,
} from "@corbits-builder/schemas/settings";
import * as auth from "../../api/auth.ts";
import * as transport from "../../api/transport.ts";
import { wording } from "../../config.ts";
import { keys } from "../../queries/keys.ts";
import { Profiles } from "./profiles.tsx";
import { available, editorProviders, useProfiles } from "./profiles.model.ts";
import type { ProfilesViewProps } from "./profiles.view.tsx";

const spies: { mockRestore(): void }[] = [];

afterEach(() => {
  while (spies.length > 0) spies.pop()?.mockRestore();
});

function tiers(provider: string): Tiers {
  const binding = { provider, model: "m", effort: "medium" as const };
  return { low: binding, medium: binding, high: binding, max: binding };
}

function catalog(): ModelCatalog {
  return {
    providers: [
      {
        id: "xai",
        plugin: "xai",
        kind: "login",
        label: "xAI",
        hint: "xAI",
        baseURL: "https://x.ai",
        models: [{ id: "m", label: "Grok 4.7" }],
        connections: [],
      },
      {
        id: "anthropic",
        plugin: "anthropic",
        kind: "api_key",
        label: "Anthropic",
        hint: "Anthropic",
        baseURL: "https://api.anthropic.com",
        models: [{ id: "m", label: "Claude" }],
        connections: [
          {
            id: "c1",
            name: "Anthropic",
            status: "connected",
            credentialSet: true,
          },
        ],
      },
      {
        id: "openai",
        plugin: "openai-responses",
        kind: "api_key",
        label: "OpenAI",
        hint: "OpenAI",
        baseURL: "https://api.openai.com/v1",
        models: [{ id: "m", label: "GPT" }],
        connections: [
          {
            id: "c2",
            name: "OpenAI",
            status: "connected",
            credentialSet: true,
          },
        ],
      },
    ],
    roles: [{ id: "coordinator", label: "Coordinator", hint: "", tier: "low" }],
    tiers: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "max", label: "Max" },
    ],
    efforts: [{ id: "medium", label: "Medium" }],
    customApis: [],
    profiles: [
      {
        id: "xai_default",
        label: "Grok",
        hint: "Not connected",
        tiers: tiers("xai"),
        available: false,
      },
      {
        id: "anthropic_default",
        label: "Claude",
        hint: "Anthropic",
        tiers: tiers("anthropic"),
        available: true,
      },
      {
        id: "openai_default",
        label: "GPT",
        hint: "OpenAI",
        tiers: tiers("openai"),
        available: true,
      },
    ],
  };
}

function renderProfiles(choice: ModelChoice | null, models = catalog()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(keys.modelCatalog, models);
  client.setQueryData(keys.modelChoiceField, { value: choice, version: 1 });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Profiles />
    </QueryClientProvider>,
  );
}

function Probe({ onRead }: { onRead: (props: ProfilesViewProps) => void }) {
  onRead(useProfiles());
  return null;
}

function captureProfiles(client: QueryClient): ProfilesViewProps {
  const captured: ProfilesViewProps[] = [];
  renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Probe onRead={(props) => captured.push(props)} />
    </QueryClientProvider>,
  );
  const view = captured[0];
  if (view === undefined) throw new Error("expected ProfilesViewProps");
  return view;
}

function settingsReceipt(
  models: { value: ModelChoice | null; version: number },
  conflicts: SettingsConflict[] = [],
): SettingsReceipt {
  const savedFields: SettingsReceipt["savedFields"] = [];
  if (conflicts.length === 0) savedFields.push("models");
  return {
    record: {
      scope: "personal",
      fields: {
        providerNames: { value: null, version: 0 },
        title: { value: null, version: 0 },
        models,
      },
    },
    savedFields,
    conflicts,
  };
}

function readProfiles(choice: ModelChoice | null, models = catalog()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(keys.modelCatalog, models);
  client.setQueryData(keys.modelChoiceField, { value: choice, version: 1 });
  return captureProfiles(client);
}

describe("Profiles", () => {
  test("marks only connected profiles as runnable and the chosen one as active", () => {
    const view = readProfiles({ profile: "anthropic_default" });
    expect(
      view.list?.profiles.map(({ id, active, runnable }) => ({
        id,
        active,
        runnable,
      })),
    ).toEqual([
      { id: "xai_default", active: false, runnable: false },
      { id: "anthropic_default", active: true, runnable: true },
      { id: "openai_default", active: false, runnable: true },
    ]);
    const html = renderProfiles({ profile: "anthropic_default" });
    // Only GPT is runnable and not active; Grok is unavailable so it has no Use button.
    expect(html.split(`>${wording.profiles.use}<`).length - 1).toBe(1);
  });

  test("falls back to automaticProfile when the saved profile's provider is no longer connected", () => {
    const models = catalog();
    models.automaticProfile = "anthropic_default";
    models.unresolved = {
      code: "model_profile_required",
      message: "Choose a connected profile.",
    };
    const view = readProfiles({ profile: "xai_default" }, models);
    expect(
      view.list?.profiles.filter((entry) => entry.active).map((e) => e.id),
    ).toEqual(["anthropic_default"]);
  });

  test("shows the unresolved banner when the saved profile's provider is disconnected and none is automatic", () => {
    const models = catalog();
    models.unresolved = {
      code: "model_profile_required",
      message: "Choose a connected profile.",
    };
    const html = renderProfiles({ profile: "xai_default" }, models);
    expect(html).toContain("Choose a connected profile.");
  });

  test("lists only connected providers when building a custom profile", () => {
    const models = catalog();
    expect(editorProviders(models).map((entry) => entry.id)).toEqual([
      "anthropic",
      "openai",
    ]);
    expect(editorProviders(models, "xai").map((entry) => entry.id)).toEqual([
      "xai",
      "anthropic",
      "openai",
    ]);
    expect(available(models, tiers("anthropic"))).toBe(true);
    expect(available(models, tiers("xai"))).toBe(false);
  });

  test("omits synthetic effort in profile details when a custom model accepts no efforts", () => {
    const models = catalog();
    models.providers.push({
      id: "ollama",
      plugin: "openai-compatible",
      kind: "custom",
      label: "Ollama",
      hint: "OpenAI Chat Completions",
      baseURL: "http://127.0.0.1:11434/v1",
      models: [
        {
          id: "qwen3",
          label: "Qwen 3",
          contextWindow: 32768,
          maxOutputTokens: 4096,
          efforts: [],
        },
      ],
      connections: [
        {
          id: "c3",
          name: "Ollama",
          credentialSet: false,
          keyless: true,
        },
      ],
    });
    const binding = {
      provider: "ollama",
      model: "qwen3",
      effort: "medium" as const,
    };
    const html = renderProfiles(
      {
        profile: "custom_local",
        custom: [
          {
            id: "custom_local",
            label: "Local",
            tiers: {
              low: binding,
              medium: binding,
              high: binding,
              max: binding,
            },
          },
        ],
      },
      models,
    );
    expect(html).toContain("Qwen 3 on Ollama");
    expect(html).not.toContain("medium effort");
  });

  test("refreshes cached version on save conflict, ignores older responses, and drops receipt if tenant changed", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(keys.modelCatalog, catalog());
    client.setQueryData(keys.modelChoiceField, {
      value: { profile: "anthropic_default" },
      version: 1,
    });
    let currentTenant = "tenant_a";
    const baseVersions: number[] = [];
    let resolveSave: ((value: SettingsReceipt) => void) | undefined;
    const apiClient = createProductApiClient({ baseUrl: "http://hub.invalid" });
    spies.push(
      spyOn(auth, "workspaceTenantId").mockImplementation(
        async () => currentTenant,
      ),
      spyOn(transport, "productClient").mockReturnValue(apiClient),
      spyOn(apiClient, "savePersonalSettings").mockImplementation(
        async (_tenantId, body) => {
          if (body.fields.models !== undefined) {
            baseVersions.push(body.fields.models.baseVersion);
          }
          return new Promise((resolve) => {
            resolveSave = resolve;
          });
        },
      ),
    );

    // 1. Save conflict refreshes cached version so the next read uses version 2.
    captureProfiles(client).list!.onUse("openai_default");
    await Promise.resolve();
    await Promise.resolve();
    resolveSave!(
      settingsReceipt({ value: { profile: "anthropic_default" }, version: 2 }, [
        {
          field: "models",
          baseVersion: 1,
          currentVersion: 2,
          requestedValue: { profile: "openai_default" },
          currentValue: { profile: "anthropic_default" },
        },
      ]),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(baseVersions).toEqual([1]);
    expect(client.getQueryData(keys.modelChoiceField)).toEqual({
      value: { profile: "anthropic_default" },
      version: 2,
    });

    // 2. Fresh read sends baseVersion 2; a late older response cannot roll the cache backward.
    captureProfiles(client).list!.onUse("openai_default");
    await Promise.resolve();
    await Promise.resolve();
    resolveSave!(
      settingsReceipt({ value: { profile: "anthropic_default" }, version: 1 }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(baseVersions).toEqual([1, 2]);
    expect(client.getQueryData(keys.modelChoiceField)).toEqual({
      value: { profile: "anthropic_default" },
      version: 2,
    });

    // 3. Tenant switch mid-flight drops the stale receipt without overwriting cache.
    captureProfiles(client).list!.onUse("openai_default");
    await Promise.resolve();
    await Promise.resolve();
    currentTenant = "tenant_b";
    resolveSave!(
      settingsReceipt({ value: { profile: "openai_default" }, version: 3 }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(client.getQueryData(keys.modelChoiceField)).toEqual({
      value: { profile: "anthropic_default" },
      version: 2,
    });
  });
});
