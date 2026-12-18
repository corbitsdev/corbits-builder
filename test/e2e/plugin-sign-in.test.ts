import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import type {
  CredentialResponse,
  PluginSignInStarted,
  PluginSignInState,
} from "@corbits-builder/schemas/settings";

// The provider and the credential a sign-in saves the token under.
const NAME = "plugin.hoster";

// The answers the authorization server gives, which nothing the hub answers may repeat.
const CODE = "code-from-the-provider";
const FIRST = { access: "access-first", refresh: "refresh-first" };
const RENEWED = { access: "access-renewed", refresh: "refresh-renewed" };

// Hoster's authorization server and API on this machine: it registers clients, answers the code it
// was given for the PKCE verifier its challenge was made from, renews tokens, and revokes them,
// keeping every request it got. An address another one points a credential at counts its calls too.
const got: {
  path: string;
  form: URLSearchParams;
  authorization: string | null;
}[] = [];
let revokeAnswers = 200;
const challenges = new Map<string, string>();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    const path = new URL(request.url).pathname;
    const text = await request.text();
    const form = new URLSearchParams(
      request.headers.get("content-type")?.includes("json") ? "" : text,
    );
    got.push({
      path,
      form,
      authorization: request.headers.get("authorization"),
    });
    if (path === "/oauth/register")
      return Response.json({ client_id: "client-1" }, { status: 201 });
    if (path === "/oauth/revoke")
      return new Response(null, { status: revokeAnswers });
    if (
      path === "/oauth/token" &&
      form.get("grant_type") === "authorization_code"
    ) {
      const verifier = form.get("code_verifier") ?? "";
      const challenge = createHash("sha256")
        .update(verifier)
        .digest("base64url");
      if (form.get("code") !== CODE || !challenges.has(challenge))
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({
        access_token: FIRST.access,
        refresh_token: FIRST.refresh,
        expires_in: 3600,
        info: {
          name: "Ann Example",
          email: "ann@example.com",
          uuid: "user-1",
          team_uuid: "team-1",
          team_name: "Acme team",
        },
      });
    }
    if (path === "/oauth/token" && form.get("grant_type") === "refresh_token")
      return Response.json({
        access_token: RENEWED.access,
        refresh_token: RENEWED.refresh,
        expires_in: 3600,
      });
    return Response.json({ error: "invalid_request" }, { status: 400 });
  },
});
const ORIGIN = `http://127.0.0.1:${String(server.port)}`;

// The hub reads its plugins once, from the repository's plugins folder, when it loads. The fixture
// that signs in is copied there, its provider being this file's server, and resolves its imports
// through the hub's own dependencies.
const ROOT = join(import.meta.dir, "../..");
const INSTALLED = join(ROOT, "plugins", "hoster");
await rm(INSTALLED, { recursive: true, force: true });
await cp(join(ROOT, "apps/hub/src/plugins/fixtures/hoster"), INSTALLED, {
  recursive: true,
});
await symlink(
  join(ROOT, "apps/hub/node_modules"),
  join(INSTALLED, "node_modules"),
);
const manifest = await Bun.file(join(INSTALLED, "package.json")).json();
const declared = manifest.builder.credentials.hoster;
declared.origin = ORIGIN;
Object.assign(declared.signIn, {
  authorize: `${ORIGIN}/oauth/authorize`,
  token: `${ORIGIN}/oauth/token`,
  revoke: `${ORIGIN}/oauth/revoke`,
  client: { register: `${ORIGIN}/oauth/register` },
});
await writeFile(join(INSTALLED, "package.json"), JSON.stringify(manifest));
const { startInProcessHub } = await import("./support/in-process-hub.ts");
const { CATALOG } = await import("@corbits-builder/hub/plugins/catalog");
const { createPluginSignIns, signInCredentials } =
  await import("@corbits-builder/hub/credentials/sign-ins");
const { startTokenRefresher } =
  await import("@corbits-builder/hub/credentials/refresher");

let hub: Awaited<ReturnType<typeof startInProcessHub>>;
let workspace: string;
// Every body the hub answered the person with.
const answered: string[] = [];

beforeAll(async () => {
  hub = await startInProcessHub();
  workspace = (
    await json<{ id: string }>("POST", "/api/workspaces", {
      name: "Workspace",
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await hub?.close();
  await server.stop(true);
  await rm(INSTALLED, { recursive: true, force: true });
});

// What the hub answered, or the error naming its status and body; every body kept.
async function send(
  method: "GET" | "POST",
  path: string,
  body?: object,
  credentials?: Record<string, string>,
) {
  try {
    const text = await (await hub.call(method, path, body, credentials)).text();
    answered.push(text);
    return text;
  } catch (error) {
    answered.push(String(error));
    throw error;
  }
}
const json = async <T>(
  method: "GET" | "POST",
  path: string,
  body?: object,
  credentials?: Record<string, string>,
) => JSON.parse(await send(method, path, body, credentials)) as T;
const refusal = (call: Promise<unknown>) =>
  // oxlint-disable-next-line promise/prefer-await-to-then
  call.then(
    () => "answered",
    (error: unknown) => String(error),
  );

// A project of the workspace, in a tenant of its own, as the hub makes one.
const project = async () =>
  (await hub.seedProject("Hosted", workspace)).person.tenantId;

const signIns = (tenant: string) => `/api/tenants/${tenant}/plugin-sign-ins`;

// Starts a sign-in and notes the PKCE challenge the provider would keep from its address.
async function start(tenant: string) {
  const started = await json<PluginSignInStarted>("POST", signIns(tenant), {
    credential: "hoster",
  });
  const url = new URL(started.url);
  challenges.set(url.searchParams.get("code_challenge")!, started.id);
  return { ...started, address: url };
}

// The provider sends the person's browser back with the code for the sign-in's state.
const callback = (
  started: { address: URL },
  credentials?: Record<string, string>,
  query = `code=${CODE}`,
) =>
  send(
    "GET",
    `/api/oauth/callback?state=${started.address.searchParams.get("state")!}&${query}`,
    undefined,
    credentials,
  );

type Page<T> = { data: T[] };

// The tenant's own credential under the sign-in's name, as the person's credentials list shows it.
const held = async (tenant: string) =>
  (
    await json<Page<CredentialResponse>>(
      "GET",
      `/api/tenants/${tenant}/credentials`,
    )
  ).data.find(({ name }) => name === NAME);

const tokenCalls = () => got.filter(({ path }) => path === "/oauth/token");

// No answer the hub gave carries a code, a token or a verifier, checked after each test for the
// answers it was given.
let checked = 0;
afterEach(() => {
  const fresh = answered.slice(checked);
  checked = answered.length;
  const verifiers = tokenCalls().flatMap(({ form }) => {
    const verifier = form.get("code_verifier");
    return verifier ? [verifier] : [];
  });
  for (const body of fresh)
    for (const secret of [
      CODE,
      FIRST.access,
      FIRST.refresh,
      RENEWED.access,
      RENEWED.refresh,
      ...verifiers,
    ])
      expect(body).not.toContain(secret);
});

test("a sign-in is saved for one project, never a workspace", async () => {
  expect(
    await refusal(send("POST", signIns(workspace), { credential: "hoster" })),
  ).toContain('"code":"sign_in_project_only"');
});

test("a callback that comes back without the session of the person who started the sign-in exchanges nothing and fails it", async () => {
  const tenant = await project();
  const other = await hub.seedProject("Someone else's");
  const { cookie } = await hub.seedMember(other.person, other.projectId, []);
  const before = tokenCalls().length;
  for (const session of [{ cookie }, {}]) {
    const started = await start(tenant);
    const page = await refusal(callback(started, session));
    expect(page).toContain("HTTP 400");
    expect(page).toContain("The sign-in did not finish");
    expect(page).not.toContain(CODE);
    expect(
      await json<PluginSignInState>("GET", `${signIns(tenant)}/${started.id}`),
    ).toEqual({ status: "failed", code: "sign_in_other_session" });
  }
  expect(tokenCalls()).toHaveLength(before);
  expect(await held(tenant)).toBeUndefined();
});

test("a callback with the starter's session saves an active project-owned sign-in pinned to the declared origin, keeping no email or token address", async () => {
  const tenant = await project();
  const started = await start(tenant);
  expect(await callback(started)).toContain("signed in. Close this tab");
  expect(
    await json<PluginSignInState>("GET", `${signIns(tenant)}/${started.id}`),
  ).toEqual({ status: "done" });
  const saved = await held(tenant);
  expect(saved).toMatchObject({
    tenantId: tenant,
    ownerUserId: null,
    kind: "oauth",
    origin: ORIGIN,
    status: "active",
  });
  expect(saved?.metadata).toEqual({
    oauthProvider: NAME,
    origin: ORIGIN,
    account: "Acme team",
    accountId: "team-1",
  });

  // Signing in again renews the same credential.
  await callback(await start(tenant));
  expect((await held(tenant))?.id).toBe(saved!.id);
});

test("signing in where a key was pasted replaces the key", async () => {
  const tenant = await project();
  // The key the person's Settings form pastes.
  await json("POST", `/api/tenants/${tenant}/credentials`, {
    name: NAME,
    origin: ORIGIN,
    sends: "bearer",
    secret: "a-pasted-key",
  });
  expect((await held(tenant))?.kind).not.toBe("oauth");
  await callback(await start(tenant));
  const named = (
    await json<Page<CredentialResponse>>(
      "GET",
      `/api/tenants/${tenant}/credentials`,
    )
  ).data.filter(({ name }) => name === NAME);
  expect(named.map(({ kind }) => kind)).toEqual(["oauth"]);
});

test("a renewal uses the manifest's token address and the hub's client even when the credential names another", async () => {
  const tenant = await project();
  const started = await start(tenant);
  await callback(started);
  const saved = (await held(tenant))!;
  // Anyone who may manage the credential may write its metadata.
  const elsewhere = {
    oauthClientId: "someone-elses-client",
    oauthTokenUrl: `${ORIGIN}/elsewhere/token`,
  };
  await hub.db.execute(
    sql`update credential set expires_at = now(), metadata = metadata || ${JSON.stringify(elsewhere)}::jsonb where id = ${saved.id}`,
  );
  const { cipher } = hub.features();
  const db = hub.services.db.db;
  const signIns = createPluginSignIns({
    db,
    cipher,
    credentials: signInCredentials(CATALOG.credentials),
    publicURL: new URL("http://127.0.0.1:1"),
    clientName: "Builder",
    allowed: async () => true,
  });
  const Fresh = type({ fresh: "boolean" }).array();
  const fresh = async () =>
    Fresh.assert(
      await hub.db.execute(
        sql`select expires_at > now() + interval '30 minutes' as fresh from credential where id = ${saved.id}`,
      ),
    )[0]?.fresh === true;
  const refresher = startTokenRefresher({
    db,
    cipher,
    models: {},
    signIns: signIns.refreshers,
  });
  try {
    for (let tries = 0; !(await fresh()) && tries < 100; tries++)
      await Bun.sleep(50);
  } finally {
    refresher.stop();
  }
  expect(await fresh()).toBe(true);
  const refreshed = tokenCalls().filter(
    ({ form }) => form.get("grant_type") === "refresh_token",
  );
  expect(refreshed.at(-1)?.form.get("client_id")).toBe(
    started.address.searchParams.get("client_id"),
  );
  expect(got.some(({ path }) => path === "/elsewhere/token")).toBe(false);
});

test("disconnecting revokes the refresh and the access token at the provider, each in the form with the access token as bearer, and revokes the credential here, even when the provider fails", async () => {
  const tenant = await project();
  await callback(await start(tenant));
  const before = got.length;
  expect(
    await json("POST", `${signIns(tenant)}/disconnect`, {
      credential: "hoster",
    }),
  ).toEqual({ code: "disconnected" });
  const revoked = got
    .slice(before)
    .filter(({ path }) => path === "/oauth/revoke")
    .map(({ form, authorization }) => ({
      token: form.get("token"),
      authorization,
    }));
  expect(revoked).toEqual([
    { token: FIRST.refresh, authorization: `Bearer ${FIRST.access}` },
    { token: FIRST.access, authorization: `Bearer ${FIRST.access}` },
  ]);
  expect(await held(tenant)).toBeUndefined();

  await callback(await start(tenant));
  revokeAnswers = 503;
  try {
    expect(
      await json("POST", `${signIns(tenant)}/disconnect`, {
        credential: "hoster",
      }),
    ).toEqual({ code: "provider_may_hold_grant" });
  } finally {
    revokeAnswers = 200;
  }
  expect(await held(tenant)).toBeUndefined();
});
