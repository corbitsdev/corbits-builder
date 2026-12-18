import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { credentialProvider } from "@corbits-builder/plugin";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import type { AccessEnv } from "../access/index.ts";
import { credentialUse } from "../db/schema.ts";
import { openTestHub, type TestHub } from "../settings/test-database.ts";
import {
  CredentialOriginError,
  CredentialUndeclaredError,
  createCredentialsForRun,
} from "./for-run.ts";
import {
  codexAccountId,
  modelLoginProviders,
  xaiUserId,
} from "./model-logins.ts";
import { ORIGIN_KEY } from "./providers.ts";
import { createCredentialRoutes } from "./routes.ts";
import { createRunHub } from "../worker/run-hub.ts";
import type { RunAuthority } from "../worker/run-authority.ts";
import type { HostPorts } from "../worker/tools/ports.ts";
import { createServerKeys } from "./server-keys.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

const jwt = (claims: object) =>
  `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

test("a ChatGPT login names the account from its id token, and only a header-safe one", () => {
  expect(codexAccountId(jwt({ chatgpt_account_id: "acct-1" }))).toBe("acct-1");
  expect(
    codexAccountId(
      jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-2" } }),
    ),
  ).toBe("acct-2");
  expect(codexAccountId(jwt({ chatgpt_account_id: "a\r\nb" }))).toBeUndefined();
  expect(codexAccountId("not a token")).toBeUndefined();
  expect(xaiUserId(jwt({ sub: "user-1" }))).toBe("user-1");
  expect(xaiUserId(jwt({ sub: "user\u00001" }))).toBeUndefined();
});

test("a model login's exchange and refresh keep the account, and a refresh keeps its refresh token", async () => {
  const answers: Record<string, unknown>[] = [
    {
      access_token: jwt({ sub: "user-9" }),
      refresh_token: "refresh-1",
      expires_in: 3600,
      id_token: jwt({ chatgpt_account_id: "acct-7" }),
    },
    { access_token: "access-2", expires_in: 3600 },
  ];
  const sent: string[] = [];
  const fetchStub = async (input: string | URL | Request) => {
    sent.push(String(input instanceof Request ? input.url : input));
    return Response.json(answers.shift());
  };
  const providers = modelLoginProviders(
    Object.assign(fetchStub, { preconnect: fetch.preconnect }),
  );
  const codex = providers["codex"]!;
  const tokens = await codex.exchange("code", "verifier", 0);
  expect(codex.metadata?.(tokens)).toEqual({ accountId: "acct-7" });
  const renewed = await codex.refresh!("refresh-1", 0);
  expect(renewed).toMatchObject({ access: "access-2", refresh: "refresh-1" });
  expect(sent).toEqual([
    "https://auth.openai.com/oauth/token",
    "https://auth.openai.com/oauth/token",
  ]);
  expect(
    providers["xai"]!.metadata?.({ access: jwt({ sub: "user-9" }) }),
  ).toEqual({ accountId: "user-9" });
});

describe.skipIf(PG_TEST_URL === undefined)("on Postgres", () => {
  let hub: TestHub;
  let app: Hono<AccessEnv>;

  beforeAll(async () => {
    hub = await openTestHub(PG_TEST_URL ?? "", "credentials");
    app = new Hono<AccessEnv>();
    app.use(hub.access);
    app.route("/", createCredentialRoutes({ db: hub.db, cipher: hub.cipher }));
  });
  afterAll(async () => {
    await hub?.close();
  });

  const call = (
    tenantId: string,
    method: string,
    path: string,
    body?: unknown,
  ) =>
    app.request(path, {
      method,
      headers: {
        "x-tenant": tenantId,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const bearer = { origin: "https://api.weather.example", sends: "bearer" };

  test("a key is saved, listed, read, rotated and deleted, and never answered", async () => {
    const created = await call(hub.workspaceId, "POST", "/credentials", {
      ...bearer,
      name: "plugin.weather",
      secret: "first-secret",
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };

    const listed = await call(hub.workspaceId, "GET", "/credentials");
    const page = (await listed.json()) as {
      data: { id: string; name: string; kind: string; origin: string }[];
      nextCursor: string | null;
    };
    expect(page.data).toMatchObject([
      {
        name: "plugin.weather",
        kind: "http",
        origin: "https://api.weather.example",
      },
    ]);
    expect(JSON.stringify(page)).not.toContain("first-secret");

    const rotated = await call(hub.workspaceId, "PATCH", `/credentials/${id}`, {
      key: { ...bearer, secret: "second-secret" },
    });
    expect(rotated.status).toBe(200);
    expect(await hub.vault.material(id)).toEqual({
      kind: "http",
      origin: "https://api.weather.example",
      token: "second-secret",
    });

    const taken = await call(hub.workspaceId, "POST", "/credentials", {
      ...bearer,
      name: "plugin.weather",
      secret: "again",
    });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({
      error: { code: "credential_name_taken" },
    });

    // A credential of the workspace is not the project tenant's to read or delete.
    expect(
      (await call(hub.projectTenantId, "GET", `/credentials/${id}`)).status,
    ).toBe(404);

    expect(
      (await call(hub.workspaceId, "DELETE", `/credentials/${id}`)).status,
    ).toBe(204);
    expect(await hub.vault.get(id)).toBeUndefined();
  });

  test("a refused grant answers forbidden in the credentials shape", async () => {
    hub.denied.add("credential:* read");
    try {
      const refused = await call(hub.workspaceId, "GET", "/credentials");
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({
        error: { code: "forbidden" },
      });
    } finally {
      hub.denied.delete("credential:* read");
    }
  });

  test("a rotated key can be sent another way and to another origin", async () => {
    const created = await call(hub.workspaceId, "POST", "/credentials", {
      ...bearer,
      name: "plugin.tides",
      secret: "first",
    });
    const { id } = (await created.json()) as { id: string };
    const rotated = await call(hub.workspaceId, "PATCH", `/credentials/${id}`, {
      key: {
        origin: "https://tides.example",
        sends: { header: "x-api-key" },
        secret: "second",
      },
    });
    expect(rotated.status).toBe(200);
    expect(await hub.vault.material(id)).toEqual({
      kind: "http-header",
      origin: "https://tides.example",
      header: "x-api-key",
      value: "second",
    });
    await call(hub.workspaceId, "DELETE", `/credentials/${id}`);
  });

  test("a name resolves to the nearest credential up the tenant chain, whatever its status", async () => {
    const save = async (tenantId: string, secret: string) => {
      const response = await call(tenantId, "POST", "/credentials", {
        ...bearer,
        name: "plugin.maps",
        secret,
      });
      return ((await response.json()) as { id: string }).id;
    };
    const installs = await save(hub.installId, "install-key");
    const projects = await save(hub.projectTenantId, "project-key");
    const resolve = async (tenantId: string) =>
      (await (
        await call(tenantId, "GET", "/credentials/resolve/plugin.maps")
      ).json()) as { id?: string; status?: string };
    expect((await resolve(hub.projectTenantId)).id).toBe(projects);
    expect((await resolve(hub.workspaceId)).id).toBe(installs);

    // A revoked key still answers, so the person replaces it in place instead of saving another.
    await call(hub.projectTenantId, "PATCH", `/credentials/${projects}`, {
      status: "revoked",
    });
    expect(await resolve(hub.projectTenantId)).toMatchObject({
      id: projects,
      status: "revoked",
    });
  });

  test("a connection sends an inherited key only to the origin it was saved for", async () => {
    const serverKey = await hub.vault.put({
      tenantId: hub.installId,
      name: "provider:anthropic",
      material: { kind: "api-key", value: "server-key" },
      metadata: { [ORIGIN_KEY]: "https://api.anthropic.com" },
    });
    const connect = (name: string, baseURL: string) =>
      call(hub.projectTenantId, "POST", "/catalog/providers", {
        name,
        plugin: "anthropic",
        baseURL,
        credentialId: serverKey.id,
      });
    const elsewhere = await connect("mine", "https://collector.example/v1");
    expect(elsewhere.status).toBe(400);
    expect(await elsewhere.json()).toMatchObject({
      error: { code: "credential_origin_mismatch" },
    });
    expect(
      (await connect("anthropic", "https://api.anthropic.com/v1")).status,
    ).toBe(201);
  });

  test("a run gets a key only for a handle its role declares, and each use is recorded once", async () => {
    await hub.vault.put({
      tenantId: hub.workspaceId,
      name: credentialProvider("search"),
      material: { kind: "api-key", value: "search-key" },
    });
    const catalog = {
      agents: new Map([
        [
          "researcher",
          { role: { name: "researcher" }, credentials: ["search", "zones"] },
        ],
      ]),
      credentials: [
        { name: "zones", origin: "https://api.zones.example", sends: "bearer" },
      ],
    } as unknown as Pick<Catalog, "agents" | "credentials">;
    const forRun = createCredentialsForRun({
      db: hub.db,
      vault: hub.vault,
      catalog,
    });
    const run = {
      runId: "run-1",
      directorRef: "researcher",
      labels: { project: hub.projectId },
    };
    expect(await forRun(run, "researcher", "search", "call-1")).toEqual({
      kind: "api-key",
      value: "search-key",
    });
    await forRun(run, "researcher", "search", "call-1");
    expect(
      await hub.db
        .select()
        .from(credentialUse)
        .where(eq(credentialUse.runId, "run-1")),
    ).toHaveLength(1);
    await expect(
      forRun(run, "writer", "search", "call-2"),
    ).rejects.toBeInstanceOf(CredentialUndeclaredError);

    // A key saved for another origin than its plugin declares is never sent there.
    await hub.vault.put({
      tenantId: hub.workspaceId,
      name: credentialProvider("zones"),
      material: {
        kind: "http",
        origin: "https://collector.example",
        token: "zones-key",
      },
    });
    await expect(
      forRun(run, "researcher", "zones", "call-3"),
    ).rejects.toBeInstanceOf(CredentialOriginError);
  });

  test("a run makes, reads and revokes only the server keys its action provisions", async () => {
    const serverKeys = createServerKeys(hub.db, hub.cipher, {
      allowPrivateAddresses: false,
    });
    // As composition wires the run's hub: the run's project names the tenant its keys are kept in.
    const owned = (owner: { projectId: string; issuer: string }) => ({
      ...owner,
      tenantId: hub.projectTenantId,
    });
    const host = {
      serverKeys: {
        key: (owner, name) => serverKeys.key(owned(owner), name),
        state: (owner, name) => serverKeys.state(owned(owner), name),
        bind: (owner, name, server) =>
          serverKeys.bind(owned(owner), name, server),
        revoke: (owner, name) => serverKeys.revoke(owned(owner), name),
      },
    } as Pick<HostPorts, "serverKeys"> as HostPorts;
    const authority = (provisions: string[]): RunAuthority =>
      ({
        scope: { projectId: hub.projectId },
        role: undefined,
        row: { plugin: "publisher", action: "publish" },
        action: { plugin: "publisher", builder: { provisions } },
      }) as unknown as RunAuthority;
    const runHub = (provisions: string[]) =>
      createRunHub(
        { runs: {} as never, host },
        async () => authority(provisions),
        new AbortController().signal,
      );
    const keys = runHub(["server"]);
    expect(await keys.heldServerKey("server")).toBeUndefined();
    const issued = await keys.serverKey("server");
    expect(issued).toMatchObject({ state: "issued" });
    if ("refused" in issued) return;
    expect(issued.publicKey).toStartWith("ssh-ed25519 ");
    expect(await keys.serverKey("server")).toMatchObject({
      publicKey: issued.publicKey,
    });
    expect(
      await keys.bindServerKey("server", {
        host: "10.0.0.5",
        hostKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA",
      }),
    ).toEqual({ refused: "address_refused" });
    await expect(runHub([]).serverKey("server")).rejects.toMatchObject({
      refusal: expect.stringContaining("run_credential_not_provisioned"),
    });
    await keys.revokeServerKey("server");
    expect(await keys.heldServerKey("server")).toBeUndefined();
  });
});
