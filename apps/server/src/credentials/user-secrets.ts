import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { type } from "arktype";
import { mayChange } from "../auth/auth.ts";
import { json, readJsonBody, refuse, requireParam, type Router } from "../auth/router.ts";
import { readEvents } from "../db/db.ts";
import type { Store } from "../db/store.ts";
import { currentVault, type UserSecretRow, type Vault } from "./vault.ts";

export const SECRET_APPROVE_LABEL = "Approve proxy access (Recommended)";
export const SECRET_DENY_LABEL = "Deny access";

const USER_SECRETS_PREFIX = "/api/tenants/:tenantId/user-secrets";
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const AUTH_SCHEME_PATTERN = /^[A-Za-z]+ /;

const HOP_HEADERS = [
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

const DECODED_HEADERS = ["content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie"];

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

const SecretQuestionEvent = type({
  type: "'question'",
  question: {
    id: "string > 0",
    "resume?": {
      call: {
        command: "'secrets.request'",
        secretId: "string > 0",
        name: "string > 0",
      },
    },
  },
});

const SecretAnswerEvent = type({
  type: "'answer'",
  id: "string > 0",
  answer: {
    answers: "Record<string, string[]>",
  },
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

function normalizeAllowedHost(raw: string | undefined): { ok: true; value: string | null } | { ok: false; message: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, value: null };
  try {
    const parsed = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
    if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== "/" && parsed.pathname !== "")) {
      return { ok: false, message: "allowedHost must be a host name (for example api.example.com) without path or credentials." };
    }
    return { ok: true, value: parsed.host.toLowerCase() };
  } catch {
    return { ok: false, message: "allowedHost must be a valid host name." };
  }
}

function normalizeHeaderName(raw: string | undefined): { ok: true; value: string } | { ok: false; message: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, value: "Authorization" };
  if (!HEADER_NAME_PATTERN.test(trimmed)) {
    return { ok: false, message: "headerName must be a valid HTTP header name." };
  }
  return { ok: true, value: trimmed };
}

function denySecretChange(store: Store | undefined, request: Request, tenantId: string): Response | undefined {
  return mayChange(store, request, tenantId)
    ? undefined
    : refuse(403, "forbidden", "A member of this workspace can view secret metadata but not change secrets.");
}

function isAllowedProtocol(url: URL): boolean {
  return url.protocol === "https:";
}

function unwrapHostname(hostname: string): string {
  const lowered = hostname.trim().toLowerCase().replace(/\.+$/, "");
  return lowered.startsWith("[") && lowered.endsWith("]") ? lowered.slice(1, -1) : lowered;
}

const BLOCKED_IPV4_CIDRS: readonly (readonly [number, number])[] = [
  [0x00000000, 0xff000000], // 0.0.0.0/8
  [0x0a000000, 0xff000000], // 10.0.0.0/8
  [0x64400000, 0xffc00000], // 100.64.0.0/10 (CGNAT)
  [0x7f000000, 0xff000000], // 127.0.0.0/8
  [0xa9fe0000, 0xffff0000], // 169.254.0.0/16
  [0xac100000, 0xfff00000], // 172.16.0.0/12
  [0xc0000000, 0xffffff00], // 192.0.0.0/24
  [0xc0a80000, 0xffff0000], // 192.168.0.0/16
  [0xc6120000, 0xfffe0000], // 198.18.0.0/15
  [0xe0000000, 0xe0000000], // 224.0.0.0/4 and 240.0.0.0/4
];

function isBlockedIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a = 0, b = 0, c = 0, d = 0] = parts;
  const value = ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
  return BLOCKED_IPV4_CIDRS.some(([network, mask]) => ((value & mask) >>> 0) === network);
}

function parseIpv6Groups(address: string): number[] | undefined {
  const withoutZone = address.split("%")[0] ?? "";
  const halves = withoutZone.split("::");
  if (halves.length > 2) return undefined;
  const parseSide = (side: string): number[] | undefined => {
    if (!side) return [];
    const groups: number[] = [];
    const tokens = side.split(":");
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i] ?? "";
      if (token.includes(".")) {
        if (i !== tokens.length - 1 || isIP(token) !== 4) return undefined;
        const octets = token.split(".").map(Number);
        groups.push(((octets[0] ?? 0) << 8) | (octets[1] ?? 0), ((octets[2] ?? 0) << 8) | (octets[3] ?? 0));
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(token)) return undefined;
        groups.push(Number.parseInt(token, 16));
      }
    }
    return groups;
  };
  const left = parseSide(halves[0] ?? "");
  const right = halves.length === 2 ? parseSide(halves[1] ?? "") : [];
  if (!left || !right) return undefined;
  if (halves.length === 1) return left.length === 8 ? left : undefined;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return undefined;
  return [...left, ...Array.from<number>({ length: missing }).fill(0), ...right];
}

function isBlockedIpv6Prefix(groups: readonly number[]): boolean {
  const g0 = groups[0] ?? 0;
  const g1 = groups[1] ?? 0;
  const isNat64 = g0 === 0x0064 && g1 === 0xff9b && groups.slice(2, 6).every((group) => group === 0);
  return isNat64 || (g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xff00) === 0xff00;
}

function isBlockedIpv6(address: string): boolean {
  const groups = parseIpv6Groups(address);
  if (!groups || groups.length !== 8) return true;
  const allZeroPrefix = groups.slice(0, 5).every((group) => group === 0);
  const g5 = groups[5] ?? 0;
  const g6 = groups[6] ?? 0;
  const g7 = groups[7] ?? 0;
  // Unspecified (::) and loopback (::1)
  if (allZeroPrefix && g5 === 0 && g6 === 0 && g7 <= 1) return true;
  // IPv4-mapped IPv6 (::ffff:a.b.c.d)
  if (allZeroPrefix && g5 === 0xffff) {
    return isBlockedIpv4(`${String(g6 >> 8)}.${String(g6 & 0xff)}.${String(g7 >> 8)}.${String(g7 & 0xff)}`);
  }
  // NAT64 (64:ff9b::/96), unique local (fc00::/7), link-local (fe80::/10), and multicast (ff00::/8)
  return isBlockedIpv6Prefix(groups);
}

export function isBlockedIp(address: string): boolean {
  const clean = unwrapHostname(address);
  const version = isIP(clean);
  if (version === 4) return isBlockedIpv4(clean);
  if (version === 6) return isBlockedIpv6(clean);
  return false;
}

export function isBlockedHost(hostname: string): boolean {
  const clean = unwrapHostname(hostname);
  if (!clean || clean === "localhost" || clean.endsWith(".localhost")) return true;
  return isBlockedIp(clean);
}

/** Returns public secret summaries for a tenant without ever exposing secret values. */
export function listUserSecrets(vault: Vault, tenantId: string): UserSecretSummary[] {
  return vault.data.userSecrets
    .filter((row) => row.tenantId === tenantId)
    .map(({ name, description, allowedHost }) => ({ name, description, allowedHost }));
}

/** Looks up a tenant's secret metadata by name. */
export function findUserSecret(vault: Vault, tenantId: string, name: string): UserSecretRow | undefined {
  return vault.data.userSecrets.find((row) => row.tenantId === tenantId && row.name === name);
}

/** Checks whether the person explicitly approved proxying this secret ID for the project. */
export async function isSecretApprovedForProject(
  projectId: string,
  secretId: string,
  vault: Vault | undefined = currentVault(),
): Promise<boolean> {
  if (vault?.data.revokedSecretIds?.includes(secretId)) return false;
  const events = await readEvents<unknown>(projectId);
  const questionIds = new Set<string>();
  let decision = false;
  for (const raw of events) {
    const question = SecretQuestionEvent(raw);
    if (!(question instanceof type.errors)) {
      if (question.question.resume?.call.secretId === secretId) questionIds.add(question.question.id);
      continue;
    }
    const answer = SecretAnswerEvent(raw);
    if (!(answer instanceof type.errors) && questionIds.has(answer.id)) {
      const chosen = answer.answer.answers["approve"];
      decision = Array.isArray(chosen) && chosen.includes(SECRET_APPROVE_LABEL);
    }
  }
  return decision;
}

function buildInjectedHeaderValue(headerName: string, rawValue: string): string {
  if (headerName.toLowerCase() === "authorization" && !AUTH_SCHEME_PATTERN.test(rawValue)) {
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
): (targetUrl: string, init?: RequestInit) => Promise<Response> {
  return async (targetUrl: string, init: RequestInit = {}): Promise<Response> => {
    if (!vault) return refuse(503, "vault_unavailable", "Secrets vault is not available.");
    const secret = findUserSecret(vault, tenantId, secretName);
    if (!secret) return refuse(404, "secret_not_found", `No secret named "${secretName}".`);
    if (!(await isSecretApprovedForProject(projectId, secret.id, vault))) {
      return refuse(403, "secret_not_approved", `Secret "${secretName}" has not been approved by the person for this project.`);
    }
    if (!secret.allowedHost) {
      return refuse(403, "allowed_host_required", `Secret "${secretName}" has no allowedHost configured for proxying.`);
    }
    let target: URL;
    try {
      target = new URL(targetUrl);
    } catch {
      return refuse(400, "invalid_url", "Target URL is not valid.");
    }
    if (!isAllowedProtocol(target)) {
      return refuse(403, "insecure_protocol", "Proxied secret requests require HTTPS.");
    }
    if (target.host.toLowerCase() !== secret.allowedHost.toLowerCase()) {
      return refuse(403, "host_not_allowed", `Target host "${target.host}" does not match allowedHost "${secret.allowedHost}".`);
    }
    if (isBlockedHost(target.hostname)) {
      return refuse(403, "host_blocked", `Target host "${target.hostname}" is not allowed for secret proxying.`);
    }
    const unwrappedHost = unwrapHostname(target.hostname);
    if (isIP(unwrappedHost) === 0) {
      let resolved: { address: string }[];
      try {
        resolved = await lookup(unwrappedHost, { all: true });
      } catch {
        return refuse(502, "upstream_unreachable", `Could not resolve host "${target.hostname}".`);
      }
      if (resolved.length === 0) {
        return refuse(502, "upstream_unreachable", `Could not resolve host "${target.hostname}".`);
      }
      if (resolved.some((record) => isBlockedIp(record.address))) {
        return refuse(403, "host_blocked", `Target host "${target.hostname}" resolves to a private or loopback address.`);
      }
    }
    const rawValue = await vault.secretOf(tenantId, secret.credentialId);
    if (rawValue === undefined) {
      return refuse(404, "secret_not_found", "Secret credential is missing or revoked.");
    }
    const headers = new Headers(init.headers);
    for (const hop of HOP_HEADERS) headers.delete(hop);
    headers.set(secret.headerName, buildInjectedHeaderValue(secret.headerName, rawValue));
    let upstream: Response;
    try {
      upstream = await fetch(target, { ...init, headers, redirect: "manual" });
    } catch (cause) {
      return refuse(502, "upstream_unreachable", cause instanceof Error ? cause.message : "Upstream request failed.");
    }
    const responseHeaders = new Headers(upstream.headers);
    for (const decoded of DECODED_HEADERS) responseHeaders.delete(decoded);
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  };
}

/** Mounts tenant user-secret management and approved project proxy routes. */
export function mountUserSecrets(router: Router, vault: Vault, store: Store | undefined = router.store) {
  router.get(USER_SECRETS_PREFIX, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const secrets = vault.data.userSecrets.filter((row) => row.tenantId === tenantId).map(secretView);
    return json({ secrets });
  });

  router.post(USER_SECRETS_PREFIX, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const blocked = denySecretChange(store, request, tenantId);
    if (blocked) return blocked;
    const input = UserSecretCreate(await readJsonBody(request));
    if (input instanceof type.errors) return refuse(400, "bad_request", input.summary);
    const name = input.name.trim();
    if (!name) return refuse(400, "bad_request", "name must not be empty.");
    if (findUserSecret(vault, tenantId, name)) {
      return refuse(409, "conflict", `A secret named "${name}" already exists in this workspace.`);
    }
    const host = normalizeAllowedHost(input.allowedHost);
    if (!host.ok) return refuse(400, "bad_request", host.message);
    const header = normalizeHeaderName(input.headerName);
    if (!header.ok) return refuse(400, "bad_request", header.message);
    const description = input.description.trim();
    const credential = await vault.putSecret(tenantId, name, input.value, description || null);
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
    const blocked = denySecretChange(store, request, tenantId);
    if (blocked) return blocked;
    const row = vault.data.userSecrets.find((candidate) => candidate.id === secretId && candidate.tenantId === tenantId);
    if (!row) return refuse(404, "not_found", "No such secret.");
    vault.data.userSecrets = vault.data.userSecrets.filter((candidate) => candidate !== row);
    vault.data.revokedSecretIds ??= [];
    if (!vault.data.revokedSecretIds.includes(row.id)) vault.data.revokedSecretIds.push(row.id);
    await vault.deleteSecret(tenantId, row.credentialId);
    await vault.save();
    return new Response(null, { status: 204 });
  });

  router.post("/api/tenants/:tenantId/projects/:projectId/user-secrets/:secretName/proxy", async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const projectId = requireParam(params, "projectId");
    const secretName = requireParam(params, "secretName");
    if (!mayChange(store, request, tenantId)) {
      return refuse(403, "forbidden", "A member of this workspace can view secret metadata but not proxy secrets.");
    }
    if (store && !store.state.projects.some((project) => project.projectId === projectId && project.tenantId === tenantId)) {
      return refuse(404, "project_not_found", "No such project in this workspace.");
    }
    const input = SecretProxyRequestBody(await readJsonBody(request));
    if (input instanceof type.errors) return refuse(400, "bad_request", input.summary);
    const forward = secretProxy(tenantId, projectId, secretName, vault);
    return forward(input.url, {
      method: input.method ?? "GET",
      ...(input.headers ? { headers: input.headers } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
    });
  });
}
