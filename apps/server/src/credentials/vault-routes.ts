import { type } from "arktype";
import { mayChange } from "../auth/auth.ts";
import { json, readJsonBody, refuse, requireParam, type Router } from "../auth/router.ts";
import type { Store } from "../db/store.ts";
import { stamp, type CatalogRow, type CredentialRow, type ProviderRow, type Vault } from "./vault.ts";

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
const credentialView = ({ sealed: _sealed, sealedRefresh: _refresh, ...row }: CredentialRow) => ({ ...row, principalId: null });
const page = <T>(data: T[]) => json({ data, nextCursor: null });

const denyVaultChange = (store: Store | undefined, request: Request, tenantId: string) =>
  mayChange(store, request, tenantId)
    ? undefined
    : refuse(403, "forbidden", "A member of this workspace can read its credentials but not change them.");

function mountVaultProviders(router: Router, vault: Vault, store: Store | undefined) {
  router.get(`${VAULT_TENANT}/providers`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    return page(vault.data.providers.filter((row) => row.tenantId === tenantId));
  });
  router.post(`${VAULT_TENANT}/providers`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const blocked = denyVaultChange(store, request, tenantId);
    if (blocked) return blocked;
    const input = CreateProviderBody(await readJsonBody(request));
    if (input instanceof type.errors) return refuse(400, "bad_request", input.summary);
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
    const row = vault.data.providers.find((candidate) => candidate.id === id && candidate.tenantId === tenantId);
    return row ? json(row) : refuse(404, "not_found", "No such provider.");
  });
  router.patch(`${VAULT_TENANT}/providers/:id`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    const blocked = denyVaultChange(store, request, tenantId);
    if (blocked) return blocked;
    const row = vault.data.providers.find((candidate) => candidate.id === id && candidate.tenantId === tenantId);
    if (!row) return refuse(404, "not_found", "No such provider.");
    const input = UpdateProviderBody(await readJsonBody(request));
    if (input instanceof type.errors) return refuse(400, "bad_request", input.summary);
    if (input.plugin !== undefined) row.plugin = input.plugin;
    if (input.apiBaseUrl !== undefined) row.apiBaseUrl = input.apiBaseUrl;
    row.updatedAt = now();
    await vault.save();
    return json(row);
  });
  router.delete(`${VAULT_TENANT}/providers/:id`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    const blocked = denyVaultChange(store, request, tenantId);
    if (blocked) return blocked;
    vault.data.providers = vault.data.providers.filter((row) => !(row.id === id && row.tenantId === tenantId));
    await vault.save();
    return new Response(null, { status: 204 });
  });
}

function mountVaultCredentials(router: Router, vault: Vault, store: Store | undefined) {
  router.get(`${VAULT_TENANT}/credentials`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    return page(
      vault.data.credentials
        .filter((row) => row.tenantId === tenantId && row.status === "active" && !vault.isUserSecretCredential(tenantId, row.id))
        .map(credentialView),
    );
  });
  router.get(`${VAULT_TENANT}/credentials/resolve/:name`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const name = requireParam(params, "name");
    const row = vault.data.credentials.find(
      (candidate) =>
        candidate.tenantId === tenantId &&
        candidate.name === name &&
        candidate.status === "active" &&
        !vault.isUserSecretCredential(tenantId, candidate.id),
    );
    return row ? json(credentialView(row)) : refuse(404, "not_found", "No such credential.");
  });
  router.post(`${VAULT_TENANT}/credentials`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const blocked = denyVaultChange(store, request, tenantId);
    if (blocked) return blocked;
    const input = CreateCredentialBody(await readJsonBody(request));
    if (input instanceof type.errors) return refuse(400, "bad_request", input.summary);
    if (
      input.type === "user_secret" ||
      input.providerId === "user-secret" ||
      input.providerId.startsWith("user-secret:")
    ) {
      return refuse(400, "invalid_credential", "Use the user-secrets API to manage user-defined secrets.");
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
    if (vault.isUserSecretCredential(tenantId, id)) return refuse(404, "not_found", "No such credential.");
    const row = vault.data.credentials.find((candidate) => candidate.id === id && candidate.tenantId === tenantId);
    return row ? json(credentialView(row)) : refuse(404, "not_found", "No such credential.");
  });
  router.patch(`${VAULT_TENANT}/credentials/:id`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    if (vault.isUserSecretCredential(tenantId, id)) return refuse(404, "not_found", "No such credential.");
    const blocked = denyVaultChange(store, request, tenantId);
    if (blocked) return blocked;
    const row = vault.data.credentials.find((candidate) => candidate.id === id && candidate.tenantId === tenantId);
    if (!row) return refuse(404, "not_found", "No such credential.");
    const input = UpdateCredentialBody(await readJsonBody(request));
    if (input instanceof type.errors) return refuse(400, "bad_request", input.summary);
    if (input.secret !== undefined) row.sealed = await vault.seal(input.secret);
    if (input.status !== undefined) row.status = input.status;
    row.updatedAt = now();
    await vault.save();
    return json(credentialView(row));
  });
  router.delete(`${VAULT_TENANT}/credentials/:id`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    if (vault.isUserSecretCredential(tenantId, id)) return refuse(404, "not_found", "No such credential.");
    const blocked = denyVaultChange(store, request, tenantId);
    if (blocked) return blocked;
    vault.data.credentials = vault.data.credentials.filter((row) => !(row.id === id && row.tenantId === tenantId));
    await vault.save();
    return new Response(null, { status: 204 });
  });
}

function mountVaultCatalog(router: Router, vault: Vault, store: Store | undefined) {
  router.get(`${VAULT_TENANT}/catalog/providers`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    return page(vault.data.catalog.filter((row) => row.tenantId === tenantId));
  });
  router.post(`${VAULT_TENANT}/catalog/providers`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const blocked = denyVaultChange(store, request, tenantId);
    if (blocked) return blocked;
    const input = CreateCatalogProviderBody(await readJsonBody(request));
    if (input instanceof type.errors) return refuse(400, "bad_request", input.summary);
    const credentialId = input.credentialId ?? null;
    if (credentialId !== null) {
      if (vault.isUserSecretCredential(tenantId, credentialId)) {
        return refuse(400, "invalid_credential", "User secrets cannot be attached to a model provider.");
      }
      if (!vault.data.credentials.some((c) => c.id === credentialId && c.tenantId === tenantId)) {
        return refuse(404, "not_found", "No such credential.");
      }
    }
    const row: CatalogRow = {
      ...stamp(tenantId),
      name: input.name,
      plugin: input.plugin,
      baseURL: input.baseURL ?? "",
      credentialId,
      disabled: false,
    };
    vault.data.catalog.push(row);
    await vault.save();
    return json(row, 201);
  });
  router.patch(`${VAULT_TENANT}/catalog/providers/:id`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const id = requireParam(params, "id");
    const blocked = denyVaultChange(store, request, tenantId);
    if (blocked) return blocked;
    const row = vault.data.catalog.find((candidate) => candidate.id === id && candidate.tenantId === tenantId);
    if (!row) return refuse(404, "not_found", "No such model provider.");
    const input = UpdateCatalogProviderBody(await readJsonBody(request));
    if (input instanceof type.errors) return refuse(400, "bad_request", input.summary);
    if (input.disabled !== undefined) row.disabled = input.disabled;
    row.updatedAt = now();
    await vault.save();
    return json(row);
  });
}

/** Interchange's provider, credential and model-provider routes, which the interface's client composes. */
export function mountVault(router: Router, vault: Vault, store: Store | undefined = router.store) {
  mountVaultProviders(router, vault, store);
  mountVaultCredentials(router, vault, store);
  mountVaultCatalog(router, vault, store);
}
