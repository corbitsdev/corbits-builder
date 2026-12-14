import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cp, rm, symlink } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { Server, utils } from "ssh2";
import {
  CredentialResponse,
  type ServerKeyBind,
} from "@corbits-builder/schemas/settings";
import { hostKeyPair } from "./support/host-keys.ts";
import { runRecord, specialistRef } from "./support/runs.ts";

// The credential the run's plugin declares, and the name the hub saves the key under.
const KEY = "hoster-server";
const NAME = `plugin.${KEY}`;

// The hub reads its plugins once, from the repository's plugins folder, when it loads. The fixture
// that declares a provisioned server key is copied there, and resolves its imports through the
// hub's own dependencies.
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
const { startInProcessHub } = await import("./support/in-process-hub.ts");
const { CATALOG } = await import("@corbits-builder/hub/plugins/catalog");
const { toolContexts } =
  await import("@corbits-builder/hub/worker/tool-context");

const hostKeys = hostKeyPair();
const otherHostKeys = hostKeyPair();

function fingerprintOf(publicKey: string) {
  const parsed = utils.parseKey(publicKey);
  if (parsed instanceof Error) throw parsed;
  return `SHA256:${createHash("sha256").update(parsed.getPublicSSH()).digest("base64").replace(/=+$/, "")}`;
}
const FINGERPRINT = fingerprintOf(hostKeys.public);

// A rented server on this machine: it signs in only the keys put on it, and answers every command
// with "ran", keeping each one it ran.
function startServer() {
  const authorized: Buffer[] = [];
  const commands: string[] = [];
  const server = new Server({ hostKeys: [hostKeys.private] }, (client) => {
    client.on("error", () => {});
    client.on("authentication", (context) => {
      if (
        context.method === "publickey" &&
        authorized.some((key) => context.key.data.equals(key))
      )
        context.accept();
      else context.reject(["publickey"]);
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        accept().on("exec", (acceptExec, _reject, info) => {
          commands.push(info.command);
          const stream = acceptExec();
          stream.write("ran");
          stream.exit(0);
          stream.end();
        });
      });
    });
  });
  return new Promise<{
    port: number;
    commands: string[];
    authorize(publicKey: string): void;
    close(): void;
  }>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        port: (server.address() as AddressInfo).port,
        commands,
        authorize: (publicKey) => {
          const parsed = utils.parseKey(publicKey);
          if (parsed instanceof Error) throw parsed;
          authorized.push(parsed.getPublicSSH());
        },
        close: () => server.close(),
      }),
    ),
  );
}

let local: Awaited<ReturnType<typeof startInProcessHub>>;
let strict: Awaited<ReturnType<typeof startInProcessHub>>;
let server: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
  // A hub set to reach servers on private addresses, as in development, and one as deployed.
  [local, strict] = await Promise.all([
    startInProcessHub({ SSH_ALLOW_PRIVATE_ADDRESSES: "true" }),
    startInProcessHub(),
  ]);
  server = await startServer();
}, 120_000);

afterAll(async () => {
  server?.close();
  await Promise.all([local?.close(), strict?.close()]);
  await rm(INSTALLED, { recursive: true, force: true });
});

type Hub = typeof local;
type Seeded = Awaited<ReturnType<Hub["seedProject"]>>;

// A live run of the plugin's action in the project, admitted under the project's coordinator as
// execute admits one, and the hub as the run's tools reach it: its own project, and only what that
// action may do there. No worker takes the run, so it stays where Core put it.
async function actionRun(
  hub: Hub,
  seeded: Seeded,
  plugin: string,
  action: string,
) {
  const listed = CATALOG.actions.find(
    (each) =>
      each.kind === "workflow" &&
      each.plugin === plugin &&
      each.action === action,
  );
  if (listed?.kind !== "workflow")
    throw new Error(`${plugin} ${action} is not installed`);
  const agent = listed.agent;
  const role = CATALOG.agents.get(agent)?.role;
  if (!role) throw new Error(`${agent} is not an installed agent`);
  const coordinator = await hub.services.coordinators.active(seeded.projectId);
  if (!coordinator) throw new Error(`${seeded.projectId} holds no coordinator`);
  const runId = `r-${crypto.randomUUID().replaceAll("-", "")}`;
  await hub.db.execute(
    sql`insert into run_action (run_id, project_id, parent_run_id, plugin, action, agent, role, slot) values (${runId}, ${seeded.projectId}, ${coordinator.runId}, ${plugin}, ${action}, ${agent}, ${role.name}, ${role.slot ?? role.name})`,
  );
  const actor = await hub.services.access.actorFor(
    seeded.person.userId,
    seeded.person.tenantId,
  );
  await hub.services.runs.start(actor, {
    ref: specialistRef(plugin, agent),
    labels: actor.scope,
    content: `Seeded ${plugin} ${action}`,
    runId,
  });
  const record = await runRecord(hub.services.runs, seeded.projectId, runId);
  const { worker } = hub.features();
  const contexts = toolContexts(worker, {
    role: role.name,
    declared: role,
    optional: [],
  });
  const context = contexts.contextOf({
    run: {
      runId,
      directorRef: record.directorRef,
      labels: record.labels,
      ...(record.principal === undefined
        ? {}
        : { principal: record.principal }),
    },
    call: { id: `call-${crypto.randomUUID()}`, name: "test" },
    signal: new AbortController().signal,
  });
  return context.hub;
}

// A project, and a hoster run there the coordinator started for `action`.
async function hosterRun(hub: Hub, action: string, project?: Seeded) {
  const seeded = project ?? (await hub.seedProject("Hosted"));
  const run = await actionRun(hub, seeded, "hoster", action);
  // Every answer the run was given, to look for a private key in.
  const answers: string[] = [];
  const kept = async <T>(answer: Promise<T>) => {
    const given = await answer;
    answers.push(JSON.stringify(given));
    return given;
  };
  return {
    ...seeded,
    answers,
    key: (name = KEY) => kept(run.serverKey(name)),
    held: (name = KEY) => kept(run.heldServerKey(name)),
    bind: (server: ServerKeyBind) => kept(run.bindServerKey(KEY, server)),
    revoke: () => kept(run.revokeServerKey(KEY)),
  };
}

type HosterRun = Awaited<ReturnType<typeof hosterRun>>;

// The key the run was given; it fails on a refusal.
async function key(run: HosterRun) {
  const given = await run.key();
  if ("refused" in given) throw new Error(given.refused);
  return given;
}

// The code of the hub's refusal a run's call failed with.
async function refusal(call: Promise<unknown>) {
  try {
    await call;
  } catch (error) {
    const cause: unknown = error instanceof Error ? error.cause : undefined;
    if (typeof cause === "object" && cause !== null && "code" in cause)
      return cause.code;
    throw error;
  }
  throw new Error("The call was not refused");
}

// The credential of the name the project itself holds, as the person's session reads it; undefined
// for none.
async function held(hub: Hub, tenantId: string) {
  const response = await hub
    .call("GET", `/api/tenants/${tenantId}/credentials/resolve/${NAME}`)
    .catch((error: unknown) => {
      if (String(error).startsWith("Error: HTTP 404")) return undefined;
      throw error;
    });
  return response && CredentialResponse.assert(await response.json());
}

// A credential a person saved under the name in Settings.
async function personsKey(hub: Hub, tenantId: string) {
  return CredentialResponse.assert(
    await hub.json(
      hub.call("POST", `/api/tenants/${tenantId}/credentials`, {
        name: NAME,
        origin: "https://hosting.example",
        sends: "bearer",
        secret: "the person's own key",
      }),
    ),
  );
}

// The hub's own record of the project's key: its stage, and the private half while it holds one.
const keyRow = async (projectId: string) =>
  (await local.db.execute(
    sql`select stage, sealed_private_key from server_key where project_id = ${projectId}`,
  )) as unknown as Record<string, unknown>[];

const onServer = (port = server.port) => ({
  host: "127.0.0.1",
  port,
  hostKey: FINGERPRINT,
});

test("a run whose action provisions the key gets one key and label, the same on every ask, and never its private half", async () => {
  const run = await hosterRun(local, "create");
  // Reading the key before it is asked for makes none.
  expect(await run.held()).toBeUndefined();
  expect(await keyRow(run.projectId)).toEqual([]);
  const first = await key(run);
  expect(first).toEqual({
    publicKey: expect.stringMatching(
      /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5\S+ builder-[a-z0-9]{12}$/,
    ),
    label: expect.stringMatching(/^builder-[a-z0-9]{12}$/),
    state: "issued",
  });
  expect(await key(run)).toEqual(first);
  expect(await run.held()).toEqual(first);
  // Another run of an action that provisions it reads the same key.
  const remover = await hosterRun(local, "remove", run);
  expect(await key(remover)).toEqual(first);

  const [row] = await keyRow(run.projectId);
  expect(row?.["stage"]).toBe("issued");
  expect(row?.["sealed_private_key"]).not.toContain("PRIVATE KEY");
  expect(run.answers.join("\n")).not.toContain("PRIVATE KEY");
}, 60_000);

test("only a run of an action that provisions the name may ask for it", async () => {
  const publisher = await hosterRun(local, "publish");
  expect(await refusal(publisher.key())).toBe("run_credential_not_provisioned");
  expect(await refusal(publisher.held())).toBe(
    "run_credential_not_provisioned",
  );
  const creator = await hosterRun(local, "create");
  expect(await refusal(creator.key("hoster"))).toBe(
    "run_credential_not_provisioned",
  );
  expect(await held(local, publisher.person.tenantId)).toBeUndefined();
}, 60_000);

test("a bind names a public IP address, and a hub as deployed reaches nothing private", async () => {
  const run = await hosterRun(local, "create");
  await key(run);
  expect(await run.bind({ ...onServer(), host: "localhost" })).toEqual({
    refused: "invalid_address",
  });

  const deployed = await hosterRun(strict, "create");
  await key(deployed);
  expect(await deployed.bind(onServer())).toEqual({
    refused: "address_refused",
  });
  expect(await deployed.bind({ ...onServer(), host: "203.0.113.7" })).toEqual({
    refused: "address_refused",
  });
  expect(await held(local, run.person.tenantId)).toBeUndefined();
  expect(await held(strict, deployed.person.tenantId)).toBeUndefined();
}, 60_000);

test("a bind to a server presenting another host key runs nothing there and saves nothing", async () => {
  const run = await hosterRun(local, "create");
  const issued = await key(run);
  server.authorize(issued.publicKey);
  const before = server.commands.length;
  expect(
    await run.bind({
      ...onServer(),
      hostKey: fingerprintOf(otherHostKeys.public),
    }),
  ).toEqual({ refused: "server_host_key_mismatch" });
  expect(server.commands.length).toBe(before);
  expect(await held(local, run.person.tenantId)).toBeUndefined();
  expect(await key(run)).toEqual(issued);
}, 60_000);

test("a bind the key signs in with saves it as the project's ssh credential to that server, and forgets its private half", async () => {
  const run = await hosterRun(local, "create");
  const issued = await key(run);
  server.authorize(issued.publicKey);
  const before = server.commands.length;
  expect(await run.bind(onServer())).toEqual({
    ...issued,
    state: "bound",
    address: "127.0.0.1",
  });
  expect(server.commands.slice(before)).toEqual(["'true'"]);
  const saved = await held(local, run.person.tenantId);
  expect(saved).toMatchObject({
    name: NAME,
    tenantId: run.person.tenantId,
    ownerUserId: null,
    kind: "ssh",
    address: `ssh://127.0.0.1:${String(server.port)}`,
    status: "active",
    metadata: { publicKey: issued.publicKey },
  });
  expect(await keyRow(run.projectId)).toEqual([
    { stage: "bound", sealed_private_key: null },
  ]);
  expect(run.answers.join("\n")).not.toContain("PRIVATE KEY");
}, 60_000);

test("a bound key is refused for another server", async () => {
  const run = await hosterRun(local, "create");
  server.authorize((await key(run)).publicKey);
  await run.bind(onServer());
  expect(
    await run.bind({
      ...onServer(),
      hostKey: fingerprintOf(otherHostKeys.public),
    }),
  ).toEqual({ refused: "server_key_bound_elsewhere" });
}, 60_000);

test("a key whose credential a person revoked reads as lost, and the run's revoke removes only its own", async () => {
  const run = await hosterRun(local, "create");
  const issued = await key(run);
  server.authorize(issued.publicKey);
  await run.bind(onServer());
  const tenantId = run.person.tenantId;
  // Revoked in Settings.
  const saved = await held(local, tenantId);
  await local.call(
    "DELETE",
    `/api/tenants/${tenantId}/credentials/${saved!.id}`,
  );
  expect(await key(run)).toEqual({
    ...issued,
    state: "lost",
    address: "127.0.0.1",
  });

  // A person saves a credential of their own under the name; the run reads it as not its key, and
  // its revoke forgets only its own.
  const persons = await personsKey(local, tenantId);
  expect(await run.key()).toEqual({ refused: "server_key_taken" });
  expect(await run.revoke()).toEqual({ revoked: true });
  expect(await held(local, tenantId)).toMatchObject({
    id: persons.id,
    status: "active",
  });
  expect(await run.key()).toEqual({ refused: "server_key_taken" });
  expect(await run.revoke()).toEqual({ revoked: false });
}, 60_000);

test("a run never takes over a key a person saved, and its revoke removes the key and server it made", async () => {
  const connected = await hosterRun(local, "create");
  const persons = await personsKey(local, connected.person.tenantId);
  expect(await connected.key()).toEqual({ refused: "server_key_taken" });
  expect(await held(local, connected.person.tenantId)).toMatchObject({
    id: persons.id,
  });

  // A person saves a key after the run's was issued: the bind refuses before it reaches the server.
  const raced = await hosterRun(local, "create");
  const issued = await key(raced);
  server.authorize(issued.publicKey);
  const racing = await personsKey(local, raced.person.tenantId);
  const before = server.commands.length;
  expect(await raced.bind(onServer())).toEqual({
    refused: "server_key_taken",
  });
  expect(server.commands.length).toBe(before);
  expect(await held(local, raced.person.tenantId)).toMatchObject({
    id: racing.id,
    metadata: racing.metadata,
  });

  const made = await hosterRun(local, "create");
  const first = await key(made);
  server.authorize(first.publicKey);
  await made.bind(onServer());
  const remover = await hosterRun(local, "remove", made);
  expect(await remover.revoke()).toEqual({ revoked: true });
  expect(await held(local, made.person.tenantId)).toBeUndefined();
  // The next ask makes a new key.
  const next = await key(remover);
  expect(next.state).toBe("issued");
  expect(next.publicKey).not.toBe(first.publicKey);
  expect(next.label).not.toBe(first.label);
}, 60_000);
