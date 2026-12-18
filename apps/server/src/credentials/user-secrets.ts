import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import {
  isBlockedHost,
  isBlockedIp,
  unwrapHostname,
} from "@corbits-builder/isolation/private-ip";
import { type } from "arktype";
import { requireWorkspaceChange } from "../auth/auth.ts";
import {
  json,
  readJsonBody,
  refuse,
  requireParam,
  type Router,
} from "../auth/router.ts";
import type { Core } from "../core/runtime.ts";
import type { Store } from "../db/store.ts";
import { currentVault, type UserSecretRow, type Vault } from "./vault.ts";

export const SECRET_APPROVE_LABEL = "Approve proxy access (Recommended)";
export const SECRET_DENY_LABEL = "Deny access";

const USER_SECRETS_PREFIX = "/api/tenants/:tenantId/user-secrets";
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const AUTH_SCHEME_PATTERN = /^[A-Za-z]+ /;

// Headers that belong to one hop, which fetch sets again for the next.
export const HOP_HEADERS: readonly string[] = [
  "host",
  "connection",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-length",
];

// fetch hands back the body decoded, so these no longer describe it.
export const DECODED_HEADERS: readonly string[] = [
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
];

const PROXY_DECODED_HEADERS: readonly string[] = [
  ...DECODED_HEADERS,
  "set-cookie",
];

export const UserSecretCreate = type({
  name: "string > 0",
  description: "string",
  value: "string > 0",
  "allowedHost?": "string",
  "headerName?": "string",
});

const SecretProxyRequestBody = type({
  url: "string > 0",
  "method?": "string > 0",
  "headers?": "Record<string, string>",
  "body?": "string",
});

const SecretResumeCall = type({
  command: "'secrets.request'",
  secretId: "string > 0",
  name: "string > 0",
});

export type UserSecretView = {
  id: string;
  name: string;
  description: string;
  allowedHost: string | null;
  headerName: string;
  createdAt: string;
};

export type UserSecretSummary = {
  name: string;
  description: string;
  allowedHost: string | null;
};

function secretView(row: UserSecretRow): UserSecretView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    allowedHost: row.allowedHost,
    headerName: row.headerName,
    createdAt: row.createdAt,
  };
}

function normalizeAllowedHost(
  raw: string | undefined,
): { ok: true; value: string | null } | { ok: false; message: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, value: null };
  try {
    const parsed = new URL(
      trimmed.includes("://") ? trimmed : `https://${trimmed}`,
    );
    if (
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      (parsed.pathname !== "/" && parsed.pathname !== "")
    ) {
      return {
        ok: false,
        message:
          "allowedHost must be a host name (for example api.example.com) without path or credentials.",
      };
    }
    return { ok: true, value: parsed.host.toLowerCase() };
  } catch {
    return { ok: false, message: "allowedHost must be a valid host name." };
  }
}

function normalizeHeaderName(
  raw: string | undefined,
): { ok: true; value: string } | { ok: false; message: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, value: "Authorization" };
  if (!HEADER_NAME_PATTERN.test(trimmed)) {
    return {
      ok: false,
      message: "headerName must be a valid HTTP header name.",
    };
  }
  return { ok: true, value: trimmed };
}

const SECRET_CHANGE_DENIED =
  "A member of this workspace can view secret metadata but not change secrets.";

function isAllowedProtocol(url: URL): boolean {
  return url.protocol === "https:";
}

/** Returns public secret summaries for a tenant without ever exposing secret values. */
export function listUserSecrets(
  vault: Vault,
  tenantId: string,
): UserSecretSummary[] {
  return vault.data.userSecrets
    .filter((row) => row.tenantId === tenantId)
    .map(({ name, description, allowedHost }) => ({
      name,
      description,
      allowedHost,
    }));
}

/** Looks up a tenant's secret metadata by name. */
export function findUserSecret(
  vault: Vault,
  tenantId: string,
  name: string,
): UserSecretRow | undefined {
  return vault.data.userSecrets.find(
    (row) => row.tenantId === tenantId && row.name === name,
  );
}

/** Checks whether the person explicitly approved proxying this secret ID for the project. */
export async function isSecretApprovedForProject(
  projectId: string,
  secretId: string,
  vault: Vault | undefined = currentVault(),
  core?: Core,
): Promise<boolean> {
  if (vault?.data.revokedSecretIds?.includes(secretId)) return false;
  if (!core) return false;
  const { log } = await core.readSnapshotByProject(projectId);
  const matchingIds = new Set<string>();
  let decision = false;
  for (const event of log) {
    if (event.type === "question") {
      const call = SecretResumeCall(event.question.resume?.call);
      if (!(call instanceof type.errors) && call.secretId === secretId) {
        matchingIds.add(event.question.id);
      }
      continue;
    }
    if (event.type !== "answer" || !matchingIds.has(event.id)) continue;
    if ("answers" in event.answer) {
      const chosen = event.answer.answers["approve"];
      decision = Array.isArray(chosen) && chosen.includes(SECRET_APPROVE_LABEL);
    } else {
      decision = false;
    }
  }
  return decision;
}

function buildInjectedHeaderValue(
  headerName: string,
  rawValue: string,
): string {
  if (
    headerName.toLowerCase() === "authorization" &&
    !AUTH_SCHEME_PATTERN.test(rawValue)
  ) {
    return `Bearer ${rawValue}`;
  }
  return rawValue;
}

/**
 * Returns a proxy fetcher for a named tenant secret scoped to a project.
 * Enforces explicit human approval for the project and exact allowedHost matching before
 * injecting the decrypted header or Bearer token into outbound requests.
 */
export function secretProxy(
  tenantId: string,
  projectId: string,
  secretName: string,
  vault: Vault | undefined = currentVault(),
  core?: Core,
): (targetUrl: string, init?: RequestInit) => Promise<Response> {
  return async (
    targetUrl: string,
    init: RequestInit = {},
  ): Promise<Response> => {
    if (!vault)
      return refuse(
        503,
        "vault_unavailable",
        "Secrets vault is not available.",
      );
    const secret = findUserSecret(vault, tenantId, secretName);
    if (!secret)
      return refuse(
        404,
        "secret_not_found",
        `No secret named "${secretName}".`,
      );
    if (
      !(await isSecretApprovedForProject(projectId, secret.id, vault, core))
    ) {
      return refuse(
        403,
        "secret_not_approved",
        `Secret "${secretName}" has not been approved by the person for this project.`,
      );
    }
    if (!secret.allowedHost) {
      return refuse(
        403,
        "allowed_host_required",
        `Secret "${secretName}" has no allowedHost configured for proxying.`,
      );
    }
    let target: URL;
    try {
      target = new URL(targetUrl);
    } catch {
      return refuse(400, "invalid_url", "Target URL is not valid.");
    }
    if (!isAllowedProtocol(target)) {
      return refuse(
        403,
        "insecure_protocol",
        "Proxied secret requests require HTTPS.",
      );
    }
    if (target.username || target.password) {
      return refuse(
        400,
        "invalid_url",
        "Target URL must not contain credentials.",
      );
    }
    if (target.host.toLowerCase() !== secret.allowedHost.toLowerCase()) {
      return refuse(
        403,
        "host_not_allowed",
        `Target host "${target.host}" does not match allowedHost "${secret.allowedHost}".`,
      );
    }
    if (isBlockedHost(target.hostname)) {
      return refuse(
        403,
        "host_blocked",
        `Target host "${target.hostname}" is not allowed for secret proxying.`,
      );
    }
    const unwrappedHost = unwrapHostname(target.hostname);
    if (isIP(unwrappedHost) === 0) {
      let resolved: { address: string }[];
      try {
        resolved = await lookup(unwrappedHost, { all: true });
      } catch {
        return refuse(
          502,
          "upstream_unreachable",
          `Could not resolve host "${target.hostname}".`,
        );
      }
      if (resolved.length === 0) {
        return refuse(
          502,
          "upstream_unreachable",
          `Could not resolve host "${target.hostname}".`,
        );
      }
      if (resolved.some((record) => isBlockedIp(record.address))) {
        return refuse(
          403,
          "host_blocked",
          `Target host "${target.hostname}" resolves to a private or loopback address.`,
        );
      }
    }
    const rawValue = await vault.secretOf(tenantId, secret.credentialId);
    if (rawValue === undefined) {
      return refuse(
        404,
        "secret_not_found",
        "Secret credential is missing or revoked.",
      );
    }
    const headers = new Headers(init.headers);
    for (const hop of HOP_HEADERS) headers.delete(hop);
    headers.set(
      secret.headerName,
      buildInjectedHeaderValue(secret.headerName, rawValue),
    );
    let upstream: Response;
    try {
      upstream = await fetch(target, { ...init, headers, redirect: "manual" });
    } catch {
      return refuse(502, "upstream_unreachable", "Upstream request failed.");
    }
    const responseHeaders = new Headers(upstream.headers);
    for (const decoded of PROXY_DECODED_HEADERS)
      responseHeaders.delete(decoded);
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  };
}

/** Mounts tenant user-secret management and approved project proxy routes. */
export function mountUserSecrets(
  router: Router,
  vault: Vault,
  store: Store | undefined = router.store,
  core?: Core | (() => Core | undefined),
) {
  const resolveCore = () => (typeof core === "function" ? core() : core);
  router.get(USER_SECRETS_PREFIX, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const secrets = vault.data.userSecrets
      .filter((row) => row.tenantId === tenantId)
      .map(secretView);
    return json({ secrets });
  });

  router.post(USER_SECRETS_PREFIX, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    requireWorkspaceChange(store, request, tenantId, SECRET_CHANGE_DENIED);
    const input = UserSecretCreate(await readJsonBody(request));
    if (input instanceof type.errors)
      return refuse(400, "bad_request", input.summary);
    const name = input.name.trim();
    if (!name) return refuse(400, "bad_request", "name must not be empty.");
    if (findUserSecret(vault, tenantId, name)) {
      return refuse(
        409,
        "conflict",
        `A secret named "${name}" already exists in this workspace.`,
      );
    }
    const host = normalizeAllowedHost(input.allowedHost);
    if (!host.ok) return refuse(400, "bad_request", host.message);
    const header = normalizeHeaderName(input.headerName);
    if (!header.ok) return refuse(400, "bad_request", header.message);
    const description = input.description.trim();
    const credential = await vault.putSecret(
      tenantId,
      name,
      input.value,
      description || null,
    );
    const row: UserSecretRow = {
      id: crypto.randomUUID(),
      tenantId,
      name,
      description,
      allowedHost: host.value,
      headerName: header.value,
      credentialId: credential.id,
      createdAt: credential.createdAt,
    };
    vault.data.userSecrets.push(row);
    await vault.save();
    return json(secretView(row), 201);
  });

  router.delete(`${USER_SECRETS_PREFIX}/:secretId`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const secretId = requireParam(params, "secretId");
    requireWorkspaceChange(store, request, tenantId, SECRET_CHANGE_DENIED);
    const row = vault.data.userSecrets.find(
      (candidate) =>
        candidate.id === secretId && candidate.tenantId === tenantId,
    );
    if (!row) return refuse(404, "not_found", "No such secret.");
    vault.data.userSecrets = vault.data.userSecrets.filter(
      (candidate) => candidate !== row,
    );
    vault.data.revokedSecretIds ??= [];
    if (!vault.data.revokedSecretIds.includes(row.id))
      vault.data.revokedSecretIds.push(row.id);
    await vault.deleteSecret(tenantId, row.credentialId);
    await vault.save();
    return new Response(null, { status: 204 });
  });

  router.post(
    "/api/tenants/:tenantId/projects/:projectId/user-secrets/:secretName/proxy",
    async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const projectId = requireParam(params, "projectId");
      const secretName = requireParam(params, "secretName");
      requireWorkspaceChange(
        store,
        request,
        tenantId,
        "A member of this workspace can view secret metadata but not proxy secrets.",
      );
      if (
        store &&
        !store.state.projects.some(
          (project) =>
            project.projectId === projectId && project.tenantId === tenantId,
        )
      ) {
        return refuse(
          404,
          "project_not_found",
          "No such project in this workspace.",
        );
      }
      const input = SecretProxyRequestBody(await readJsonBody(request));
      if (input instanceof type.errors)
        return refuse(400, "bad_request", input.summary);
      const forward = secretProxy(
        tenantId,
        projectId,
        secretName,
        vault,
        resolveCore(),
      );
      return forward(input.url, {
        method: input.method ?? "GET",
        ...(input.headers ? { headers: input.headers } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
      });
    },
  );
}
