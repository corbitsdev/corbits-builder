import { CHATGPT_PROVIDER } from "@corbits-builder/ai/catalog";
import { isBlockedHost } from "@corbits-builder/isolation/private-ip";
import { type } from "arktype";
import { requireWorkspaceChange } from "../auth/auth.ts";
import {
  json,
  readJsonBody,
  refuse,
  requireParam,
  type Router,
} from "../auth/router.ts";
import { readEnv } from "../db/environment.ts";
import type { Store } from "../db/store.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { SealedChatGptTokens } from "./chatgpt-oauth.ts";
import {
  stamp,
  type CatalogRow,
  type CredentialRow,
  type ProviderRow,
  type Vault,
} from "./vault.ts";

const VAULT_TENANT = "/api/tenants/:tenantId";

const CreateProviderBody = type({
  name: "string > 0",
  plugin: "string > 0",
  "apiBaseUrl?": "string | null",
});

const UpdateProviderBody = type({
  "plugin?": "string",
  "apiBaseUrl?": "string | null",
});

const CreateCredentialBody = type({
  providerId: "string > 0",
  name: "string > 0",
  secret: "string > 0",
  "type?": "string",
  "description?": "string | null",
});

const UpdateCredentialBody = type({
  "secret?": "string",
  "status?": "'active' | 'revoked'",
});

const CreateCatalogProviderBody = type({
  name: "string > 0",
  plugin: "string > 0",
  "baseURL?": "string",
  "credentialId?": "string | null",
});

const UpdateCatalogProviderBody = type({
  "disabled?": "boolean",
});

const now = () => new Date().toISOString();
const credentialView = ({
  sealed: _sealed,
  sealedRefresh: _refresh,
  ...row
}: CredentialRow) => ({ ...row, principalId: null });
const page = <T>(data: T[]) => json({ data, nextCursor: null });

const VAULT_CHANGE_DENIED =
  "A member of this workspace can read its credentials but not change them.";

function mountVaultProviders(
  router: Router,
  vault: Vault,
  store: Store | undefined,
) {
  router.get(`${VAULT_TENANT}/providers`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    return page(
      vault.data.providers.filter((row) => row.tenantId === tenantId),
    );
  });
  router.post(`${VAULT_TENANT}/providers`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    requireWorkspaceChange(store, request, tenantId, VAULT_CHANGE_DENIED);
    const input = CreateProviderBody(await readJsonBody(request));
    if (input instanceof type.errors)
      return refuse(400, "bad_request", input.summary);
    const row: ProviderRow = {
      ...stamp(tenantId),
      name: input.name,
      plugin: input.plugin,
      apiBaseUrl: input.apiBaseUrl ?? null,
    };
    vault.data.providers.push(row);
    await vault.save();
    return json(row, 201);
  });
  router.get(`${VAULT_TENANT}/providers/:id`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    const row = vault.data.providers.find(
      (candidate) => candidate.id === id && candidate.tenantId === tenantId,
    );
    return row ? json(row) : refuse(404, "not_found", "No such provider.");
  });
  router.patch(`${VAULT_TENANT}/providers/:id`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    requireWorkspaceChange(store, request, tenantId, VAULT_CHANGE_DENIED);
    const row = vault.data.providers.find(
      (candidate) => candidate.id === id && candidate.tenantId === tenantId,
    );
    if (!row) return refuse(404, "not_found", "No such provider.");
    const input = UpdateProviderBody(await readJsonBody(request));
    if (input instanceof type.errors)
      return refuse(400, "bad_request", input.summary);
    if (input.plugin !== undefined) row.plugin = input.plugin;
    if (input.apiBaseUrl !== undefined) row.apiBaseUrl = input.apiBaseUrl;
    row.updatedAt = now();
    await vault.save();
    return json(row);
  });
  router.delete(`${VAULT_TENANT}/providers/:id`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    requireWorkspaceChange(store, request, tenantId, VAULT_CHANGE_DENIED);
    vault.data.providers = vault.data.providers.filter(
      (row) => !(row.id === id && row.tenantId === tenantId),
    );
    await vault.save();
    return new Response(null, { status: 204 });
  });
}

function mountVaultCredentials(
  router: Router,
  vault: Vault,
  store: Store | undefined,
) {
  router.get(`${VAULT_TENANT}/credentials`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    return page(
      vault.data.credentials
        .filter(
          (row) =>
            row.tenantId === tenantId &&
            row.status === "active" &&
            !vault.isUserSecretCredential(tenantId, row.id),
        )
        .map(credentialView),
    );
  });
  router.get(
    `${VAULT_TENANT}/credentials/resolve/:name`,
    (_request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const name = requireParam(params, "name");
      const row = vault.data.credentials.find(
        (candidate) =>
          candidate.tenantId === tenantId &&
          candidate.name === name &&
          candidate.status === "active" &&
          !vault.isUserSecretCredential(tenantId, candidate.id),
      );
      return row
        ? json(credentialView(row))
        : refuse(404, "not_found", "No such credential.");
    },
  );
  router.post(`${VAULT_TENANT}/credentials`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    requireWorkspaceChange(store, request, tenantId, VAULT_CHANGE_DENIED);
    const input = CreateCredentialBody(await readJsonBody(request));
    if (input instanceof type.errors)
      return refuse(400, "bad_request", input.summary);
    if (
      input.type === "user_secret" ||
      input.providerId === "user-secret" ||
      input.providerId.startsWith("user-secret:")
    ) {
      return refuse(
        400,
        "invalid_credential",
        "Use the user-secrets API to manage user-defined secrets.",
      );
    }
    const row = await vault.addCredential({
      tenantId,
      providerId: input.providerId,
      name: input.name,
      type: input.type ?? "api_key",
      secret: input.secret,
      description: input.description ?? null,
    });
    return json(credentialView(row), 201);
  });
  router.get(`${VAULT_TENANT}/credentials/:id`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    if (vault.isUserSecretCredential(tenantId, id))
      return refuse(404, "not_found", "No such credential.");
    const row = vault.data.credentials.find(
      (candidate) => candidate.id === id && candidate.tenantId === tenantId,
    );
    return row
      ? json(credentialView(row))
      : refuse(404, "not_found", "No such credential.");
  });
  router.patch(`${VAULT_TENANT}/credentials/:id`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    if (vault.isUserSecretCredential(tenantId, id))
      return refuse(404, "not_found", "No such credential.");
    requireWorkspaceChange(store, request, tenantId, VAULT_CHANGE_DENIED);
    const row = vault.data.credentials.find(
      (candidate) => candidate.id === id && candidate.tenantId === tenantId,
    );
    if (!row) return refuse(404, "not_found", "No such credential.");
    const input = UpdateCredentialBody(await readJsonBody(request));
    if (input instanceof type.errors)
      return refuse(400, "bad_request", input.summary);
    if (input.secret !== undefined)
      row.sealed = await vault.seal(input.secret, `${tenantId}:${row.id}`);
    if (input.status !== undefined) row.status = input.status;
    row.updatedAt = now();
    await vault.save();
    return json(credentialView(row));
  });
  router.delete(`${VAULT_TENANT}/credentials/:id`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    if (vault.isUserSecretCredential(tenantId, id))
      return refuse(404, "not_found", "No such credential.");
    requireWorkspaceChange(store, request, tenantId, VAULT_CHANGE_DENIED);
    vault.data.credentials = vault.data.credentials.filter(
      (row) => !(row.id === id && row.tenantId === tenantId),
    );
    await vault.save();
    return new Response(null, { status: 204 });
  });
}

function mountVaultCatalog(
  router: Router,
  vault: Vault,
  store: Store | undefined,
) {
  router.get(`${VAULT_TENANT}/catalog/providers`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    return page(vault.data.catalog.filter((row) => row.tenantId === tenantId));
  });
  router.post(`${VAULT_TENANT}/catalog/providers`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    requireWorkspaceChange(store, request, tenantId, VAULT_CHANGE_DENIED);
    const input = CreateCatalogProviderBody(await readJsonBody(request));
    if (input instanceof type.errors)
      return refuse(400, "bad_request", input.summary);
    const baseURL = (input.baseURL ?? "").trim();
    if (baseURL.length > 0) {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(baseURL);
      } catch {
        return refuse(
          400,
          "invalid_base_url",
          "Provider baseURL must be a valid URL.",
        );
      }
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
        return refuse(
          400,
          "invalid_base_url",
          "Provider baseURL must use http or https.",
        );
      }
      if (
        readEnv("NODE_ENV") === "production" &&
        isBlockedHost(parsedUrl.hostname)
      ) {
        return refuse(
          400,
          "invalid_base_url",
          "Provider baseURL cannot target private or internal addresses in production.",
        );
      }
    }
    const credentialId = input.credentialId ?? null;
    if (credentialId !== null) {
      if (vault.isUserSecretCredential(tenantId, credentialId)) {
        return refuse(
          400,
          "invalid_credential",
          "User secrets cannot be attached to a model provider.",
        );
      }
      const credential = vault.data.credentials.find(
        (c) => c.id === credentialId && c.tenantId === tenantId,
      );
      if (!credential) {
        return refuse(404, "not_found", "No such credential.");
      }
      // Prevent attaching third-party plugin/deploy credentials (e.g. DigitalOcean, Cloudflare)
      // to an arbitrary model provider baseURL.
      const providerRow = vault.data.providers.find(
        (p) => p.id === credential.providerId && p.tenantId === tenantId,
      );
      if (
        (providerRow && CATALOG.installed(providerRow.plugin) !== undefined) ||
        CATALOG.installed(credential.providerId) !== undefined
      ) {
        return refuse(
          400,
          "invalid_credential",
          "Plugin credentials cannot be attached to a model provider.",
        );
      }
      // Told by its contents, since an admin can edit the provider row it was saved under. Opened even when
      // revoked, since an admin can make it active again.
      const secret = await vault.open(
        credential.sealed,
        `${tenantId}:${credential.id}`,
      );
      if (
        input.plugin !== CHATGPT_PROVIDER &&
        !(SealedChatGptTokens(secret) instanceof type.errors)
      ) {
        return refuse(
          400,
          "invalid_credential",
          "A ChatGPT sign-in can only be attached to the ChatGPT provider.",
        );
      }
    }
    const row: CatalogRow = {
      ...stamp(tenantId),
      name: input.name,
      plugin: input.plugin,
      baseURL,
      credentialId,
      disabled: false,
    };
    vault.data.catalog.push(row);
    await vault.save();
    return json(row, 201);
  });
  router.patch(
    `${VAULT_TENANT}/catalog/providers/:id`,
    async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const id = requireParam(params, "id");
      requireWorkspaceChange(store, request, tenantId, VAULT_CHANGE_DENIED);
      const row = vault.data.catalog.find(
        (candidate) => candidate.id === id && candidate.tenantId === tenantId,
      );
      if (!row) return refuse(404, "not_found", "No such model provider.");
      const input = UpdateCatalogProviderBody(await readJsonBody(request));
      if (input instanceof type.errors)
        return refuse(400, "bad_request", input.summary);
      if (input.disabled !== undefined) row.disabled = input.disabled;
      row.updatedAt = now();
      await vault.save();
      return json(row);
    },
  );
}

/** Provider, credential, and model-provider routes consumed by the web interface. */
export function mountVault(
  router: Router,
  vault: Vault,
  store: Store | undefined = router.store,
) {
  mountVaultProviders(router, vault, store);
  mountVaultCredentials(router, vault, store);
  mountVaultCatalog(router, vault, store);
}
