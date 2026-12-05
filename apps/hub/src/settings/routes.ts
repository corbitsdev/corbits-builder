import { settingsWording } from "../config/settings.ts";
import { installRoot } from "../config/install-root.ts";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { describeRoute, resolver } from "hono-openapi";
import {
  createResolveTenant,
  requireAuth,
  type TenantEnv,
} from "@intx/hub-api";
import {
  listVisibleProviders,
  resolveTenantOwnedCredentialById,
  type DB,
} from "@intx/db";
import type { CredentialCipher } from "@intx/types";
import {
  SettingsSave,
  SettingsRecord,
  SettingsReceipt,
  SettingsProviders,
  PluginCredentials,
  type ProviderAvailability,
} from "@corbits-builder/schemas/settings";
import { PreferenceRegistry } from "@corbits-builder/schemas/preferences";
import { PluginSettingsList } from "@corbits-builder/schemas/plugin-settings";
import {
  CustomApi,
  CustomProviderCreate,
  CustomProviderReceipt,
  CustomProviderUpdate,
  ModelCatalog,
  ProviderTest,
  ProviderTestResult,
} from "@corbits-builder/schemas/models";
import { type } from "arktype";
import { preferenceRegistry } from "../config/preferences.ts";
import type { ProductConfig } from "../config/index.ts";
import {
  CUSTOM_APIS,
  EFFORTS,
  MODEL_CHOICE_REFUSALS,
  PROFILES,
  TIERS,
  bindingLimits,
  providerOfRow,
  resolveModelChoice,
  shippedOfRow,
} from "../config/models.ts";
import {
  createCustomProvider,
  modelDirectory,
  nativeCatalog,
  removeCustomProvider,
  updateCustomProvider,
} from "./custom-providers.ts";
import { readJson } from "../lib/json.ts";
import { connectedProviders } from "../projects/model-choice.ts";
import { CATALOG } from "../plugins/catalog.ts";
import {
  createAvailabilityProbe,
  probeKey,
  type AvailabilityState,
} from "../availability.ts";
import { reportAuthorization } from "../projects/authorization.ts";
import { createSettingsService } from "./service.ts";
import { ProjectError } from "../projects/errors.ts";

const SETTINGS_SCOPES = [
  { path: "/tenant", read: "tenantSettings", save: "tenantSettingsSave" },
  {
    path: "/projects/:projectId",
    read: "projectSettings",
    save: "projectSettingsSave",
  },
] as const;

const isJsonRequest = (c: Context<TenantEnv>) =>
  /^application\/json(?:\s*;|$)/i.test(c.req.header("content-type") ?? "");

const actor = (c: Context<TenantEnv>) => ({
  tenantId: c.get("tenant").id,
  principalId: c.get("principal").id,
});

// A stored row name is the catalog's unique key, not something a person chose.
function connectionName(label: string, index: number) {
  if (index === 0) return label;
  return `${label} ${index + 1}`;
}

function settingsAvailability(
  plugin: string,
  state: AvailabilityState,
): ProviderAvailability {
  if (
    ![
      "openai",
      "openai-compatible",
      "openai-responses",
      "anthropic",
      "google-genai",
    ].includes(plugin)
  )
    return { state: "unsupported" };
  if (state === "connected") return { state: "configured" };
  if (state === "unconfigured")
    return {
      state: "unconfigured",
      requiredOperatorSetup: settingsWording.operatorSetup,
    };
  return {
    state: "unavailable",
    detail: settingsWording.unavailable,
  };
}

export function createSettingsRoutes(
  db: DB["db"],
  cipher: CredentialCipher,
  config: ProductConfig,
  installRootId: string,
  nativeFetch: (request: Request) => Promise<Response>,
) {
  const app = new Hono<TenantEnv>();
  const service = createSettingsService(db);
  const probe = createAvailabilityProbe(db, cipher);
  const requireManage = async (c: Context<TenantEnv>) => {
    const allowed = await reportAuthorization(db, actor(c));
    if (!(await allowed("sb-settings:tenant", "manage")))
      throw new ProjectError(403, "forbidden");
  };
  app.use("*", requireAuth, createResolveTenant({ db }));
  app.use(
    "*",
    bodyLimit({
      maxSize: 32 * 1024,
      onError: (c) => c.json({ code: "settings_request_too_large" }, 413),
    }),
  );
  app.use("*", async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
  });
  app.onError((error, c) => {
    if (error instanceof ProjectError)
      return c.json({ code: error.code, ...error.details }, error.status);
    throw error;
  });
  app.get(
    "/providers",
    describeRoute({
      tags: ["Settings"],
      operationId: "settingsProviders",
      responses: {
        200: {
          description:
            "Native provider availability and secret-set booleans; no credential values",
          content: {
            "application/json": { schema: resolver(SettingsProviders) },
          },
        },
      },
    }),
    async (c) => {
      const { tenantId } = actor(c);
      const allowed = await reportAuthorization(db, actor(c));
      if (!(await allowed("sb-settings:tenant", "read")))
        throw new ProjectError(403, "forbidden");
      const directory = await modelDirectory(db, tenantId);
      const providers = [];
      for (const { row } of await listVisibleProviders(db, tenantId)) {
        if (!(await allowed(`model-provider:${row.id}`, "read"))) continue;
        const set = Boolean(
          row.credentialId &&
          (await resolveTenantOwnedCredentialById(
            db,
            tenantId,
            row.credentialId,
          )),
        );
        // A custom endpoint is an address a person typed, so it is probed only when they ask.
        let availability: ProviderAvailability | undefined;
        if (providerOfRow(directory, row)?.kind !== "custom")
          availability = settingsAvailability(
            row.plugin,
            await probe(tenantId, row.id),
          );
        providers.push({
          id: row.id,
          name: row.name,
          availability,
          secrets: { credential: { set } },
        });
      }
      return c.json({ providers });
    },
  );
  for (const { path, read, save } of SETTINGS_SCOPES) {
    app.get(
      path,
      describeRoute({
        tags: ["Settings"],
        operationId: read,
        responses: {
          200: {
            description: "Versioned nonsecret settings fields",
            content: {
              "application/json": { schema: resolver(SettingsRecord) },
            },
          },
        },
      }),
      async (c) =>
        c.json(await service.read(actor(c), c.req.param("projectId"))),
    );
    app.post(
      `${path}/save`,
      describeRoute({
        tags: ["Settings"],
        operationId: save,
        requestBody: {
          required: true,
          content: { "application/json": { schema: resolver(SettingsSave) } },
        },
        responses: {
          200: {
            description: "Saved fields and per-field conflicts",
            content: {
              "application/json": { schema: resolver(SettingsReceipt) },
            },
          },
          409: { description: "Idempotency conflict" },
        },
      }),
      async (c) => {
        if (!isJsonRequest(c))
          return c.json({ code: "json_content_type_required" }, 415);
        const input = await c.req.json().catch(() => null);
        return c.json(
          await service.save(actor(c), c.req.param("projectId"), input),
        );
      },
    );
  }
  app.get(
    "/preferences",
    describeRoute({
      tags: ["Settings"],
      operationId: "preferenceRegistry",
      responses: {
        200: {
          description:
            "The preferences a person can set, with their options and defaults",
          content: {
            "application/json": { schema: resolver(PreferenceRegistry) },
          },
        },
      },
    }),
    (c) => c.json(preferenceRegistry()),
  );
  app.get(
    "/plugins",
    describeRoute({
      tags: ["Settings"],
      operationId: "pluginSettings",
      responses: {
        200: {
          description:
            "Each installed plugin's declared settings with the workspace's saved values",
          content: {
            "application/json": { schema: resolver(PluginSettingsList) },
          },
        },
      },
    }),
    async (c) => c.json(await service.plugins(actor(c))),
  );
  app.get(
    "/plugin-credentials",
    describeRoute({
      tags: ["Settings"],
      operationId: "pluginCredentials",
      responses: {
        200: {
          description:
            "Each credential name installed plugins declare, with the plugins that declare it; no key",
          content: {
            "application/json": { schema: resolver(PluginCredentials) },
          },
        },
      },
    }),
    // Where a sign-in is sent is the hub's business; the interface only needs to know there is one.
    (c) =>
      c.json({
        credentials: CATALOG.credentials.map((declared) => {
          if (!("signIn" in declared) || declared.signIn === undefined)
            return declared;
          const { signIn: _, ...credential } = declared;
          return { ...credential, signIn: true };
        }),
      }),
  );
  app.get(
    "/models",
    describeRoute({
      tags: ["Settings"],
      operationId: "modelCatalog",
      responses: {
        200: {
          description:
            "The providers a person can connect, with each connection's live status; no credential values",
          content: { "application/json": { schema: resolver(ModelCatalog) } },
        },
      },
    }),
    async (c) => {
      const allowed = await reportAuthorization(db, actor(c));
      if (!(await allowed("sb-settings:tenant", "read")))
        throw new ProjectError(403, "forbidden");
      const { tenantId } = actor(c);
      const directory = await modelDirectory(db, tenantId);
      const visible = [];
      for (const { row, origin } of await listVisibleProviders(db, tenantId))
        if (await allowed(`model-provider:${row.id}`, "read"))
          visible.push({ row, fromServer: origin.tenantId === installRootId });
      const connections = await Promise.all(
        visible.map(async ({ row, fromServer }) => {
          const entry = providerOfRow(directory, row);
          let keyless: boolean | undefined;
          let status: AvailabilityState | undefined;
          if (row.disabled) status = "unavailable";
          if (entry?.kind === "custom") keyless = entry.keyless;
          else if (!row.disabled) status = await probe(tenantId, row.id);
          let note: string | undefined;
          if (fromServer) note = installRoot.connectionNote;
          return {
            entry: entry?.id,
            id: row.id,
            name: row.name,
            keyless,
            status,
            credentialSet: row.credentialId !== null,
            note,
          };
        }),
      );
      const answering = new Set(
        connections
          .filter((row) => row.status === "connected")
          .map((row) => row.entry),
      );
      const automatic = resolveModelChoice(
        directory,
        null,
        await connectedProviders(db, directory, tenantId),
      );
      let unresolved: { code: string; message: string } | undefined;
      let automaticProfile: string | undefined;
      if ("refused" in automatic)
        unresolved = {
          code: automatic.refused,
          message: MODEL_CHOICE_REFUSALS[automatic.refused],
        };
      else automaticProfile = automatic.choice.profile;
      return c.json({
        providers: directory
          // A custom provider shows only to someone who may read the connection it runs on.
          .filter(
            (entry) =>
              entry.kind !== "custom" ||
              connections.some(({ id }) => id === entry.connection),
          )
          .map((entry) => ({
            id: entry.id,
            plugin: entry.plugin,
            kind: entry.kind,
            label: entry.label,
            hint: entry.hint,
            baseURL: entry.baseURL,
            models: entry.models.map((model) => {
              const limits = bindingLimits(directory, entry.id, model.id);
              if (limits === undefined) return { ...model };
              return { ...model, efforts: [...limits.efforts] };
            }),
            connections: connections
              .filter((connection) => connection.entry === entry.id)
              .map(({ entry: _entry, ...connection }, index) => ({
                ...connection,
                name: connectionName(entry.label, index),
              })),
          })),
        roles: [...CATALOG.settings].map(([id, { label, hint, tier }]) => ({
          id,
          label,
          hint,
          tier,
        })),
        tiers: [...TIERS],
        efforts: [...EFFORTS],
        customApis: Object.entries(CUSTOM_APIS).map(([id, label]) => ({
          id,
          label,
        })),
        unresolved,
        automaticProfile,
        profiles: PROFILES.map((profile) => ({
          ...profile,
          available: Object.values(profile.tiers).every((binding) =>
            answering.has(binding.provider),
          ),
        })),
      });
    },
  );
  app.post(
    "/providers/test",
    describeRoute({
      tags: ["Settings"],
      operationId: "testProvider",
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(ProviderTest) } },
      },
      responses: {
        200: {
          description:
            "Whether the provider's model list answered this key; the key is not kept",
          content: {
            "application/json": { schema: resolver(ProviderTestResult) },
          },
        },
        400: { description: "Unknown provider or missing base URL" },
      },
    }),
    async (c) => {
      const allowed = await reportAuthorization(db, actor(c));
      if (!(await allowed("sb-settings:tenant", "read")))
        throw new ProjectError(403, "forbidden");
      const input = ProviderTest(await c.req.json().catch(() => null));
      if (input instanceof type.errors)
        throw new ProjectError(400, "invalid_provider_test");
      const baseURL = input.baseURL?.trim();
      const entry = shippedOfRow({ plugin: input.plugin, baseURL });
      if (!entry && !CustomApi.allows(input.plugin))
        throw new ProjectError(400, "unknown_provider");
      if (entry?.kind === "login")
        throw new ProjectError(400, "provider_signs_in");
      if (entry && !("secret" in input))
        throw new ProjectError(400, "secret_required");
      if (!baseURL) throw new ProjectError(400, "base_url_required");
      let secret: string | undefined;
      if ("secret" in input) secret = input.secret;
      return c.json({ status: await probeKey(input.plugin, baseURL, secret) });
    },
  );
  app.post(
    "/custom-providers",
    describeRoute({
      tags: ["Settings"],
      operationId: "createCustomProvider",
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: resolver(CustomProviderCreate) },
        },
      },
      responses: {
        200: {
          description: "The new custom provider; the key is not returned",
          content: {
            "application/json": { schema: resolver(CustomProviderReceipt) },
          },
        },
        400: { description: "Invalid name, base URL or models" },
      },
    }),
    async (c) => {
      await requireManage(c);
      if (!isJsonRequest(c))
        return c.json({ code: "json_content_type_required" }, 415);
      const input = CustomProviderCreate(await readJson(c.req));
      if (input instanceof type.errors)
        throw new ProjectError(400, "invalid_custom_provider");
      return c.json(
        await createCustomProvider(
          db,
          nativeCatalog(c, nativeFetch),
          actor(c).tenantId,
          input,
        ),
      );
    },
  );
  app.post(
    "/custom-providers/:providerId",
    describeRoute({
      tags: ["Settings"],
      operationId: "updateCustomProvider",
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: resolver(CustomProviderUpdate) },
        },
      },
      responses: {
        200: {
          description: "The custom provider as kept",
          content: {
            "application/json": { schema: resolver(CustomProviderReceipt) },
          },
        },
        400: { description: "Invalid name, base URL or models" },
        404: { description: "This workspace owns no such custom provider" },
      },
    }),
    async (c) => {
      await requireManage(c);
      if (!isJsonRequest(c))
        return c.json({ code: "json_content_type_required" }, 415);
      const input = CustomProviderUpdate(await readJson(c.req));
      if (input instanceof type.errors)
        throw new ProjectError(400, "invalid_custom_provider");
      const id = c.req.param("providerId");
      await updateCustomProvider(
        db,
        nativeCatalog(c, nativeFetch),
        actor(c).tenantId,
        id,
        input,
      );
      return c.json({ id });
    },
  );
  app.delete(
    "/custom-providers/:providerId",
    describeRoute({
      tags: ["Settings"],
      operationId: "removeCustomProvider",
      responses: {
        200: {
          description: "The connection, its key and its models are removed",
          content: {
            "application/json": { schema: resolver(CustomProviderReceipt) },
          },
        },
        404: { description: "This workspace owns no such custom provider" },
      },
    }),
    async (c) => {
      await requireManage(c);
      const id = c.req.param("providerId");
      await removeCustomProvider(
        db,
        nativeCatalog(c, nativeFetch),
        actor(c).tenantId,
        id,
      );
      return c.json({ id });
    },
  );
  app.get(
    "/me",
    describeRoute({
      tags: ["Settings"],
      operationId: "personalSettings",
      responses: {
        200: {
          description: "The signed-in person's own versioned settings fields",
          content: { "application/json": { schema: resolver(SettingsRecord) } },
        },
      },
    }),
    async (c) => c.json(await service.readPersonal(actor(c))),
  );
  app.post(
    "/me/save",
    describeRoute({
      tags: ["Settings"],
      operationId: "personalSettingsSave",
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(SettingsSave) } },
      },
      responses: {
        200: {
          description: "Saved fields and per-field conflicts",
          content: {
            "application/json": { schema: resolver(SettingsReceipt) },
          },
        },
        409: { description: "Idempotency conflict" },
      },
    }),
    async (c) => {
      if (!isJsonRequest(c))
        return c.json({ code: "json_content_type_required" }, 415);
      const input = await c.req.json().catch(() => null);
      return c.json(await service.save(actor(c), undefined, input, true));
    },
  );
  return app;
}
