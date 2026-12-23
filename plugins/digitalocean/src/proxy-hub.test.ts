import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, removeServer, type Deps } from "./provision.ts";
import { digitalOcean } from "./api.ts";
import { proxyFetch, proxyHub } from "./proxy-hub.ts";
import { BuilderUnavailable, realClock } from "./run-hub.ts";
import type { Server, Vendor } from "./vendor.ts";

const LABEL = "builder-a1b2c3d4e5f6";
const TEAM = { id: "team-1", name: "Bakery" };
const ADDRESS = "203.0.113.7";
const AGREED_AT = "2026-11-18T09:00:00.000Z";
const CHOICE = {
  size: "s-1vcpu-1gb",
  region: "fra1",
  monthly: 6,
  team: TEAM,
  at: AGREED_AT,
};
const BOUND_NOTE = {
  stage: "bound",
  id: "700",
  address: ADDRESS,
  label: LABEL,
  team: TEAM,
};
const RELEASE = {
  target: "digitalocean",
  url: `http://${ADDRESS}/`,
  version: 1,
  at: "2026-11-18T09:30:00.000Z",
};
const HELD = {
  target: "digitalocean",
  place: "DigitalOcean",
  since: AGREED_AT,
  costs: "$6 a month",
};
const AGREED = {
  "publish.take-down": [
    {
      target: "digitalocean",
      release: RELEASE.at,
      holding: HELD.since,
    },
  ],
};
const SERVER: Server = {
  id: "700",
  name: LABEL,
  state: "running",
  address: ADDRESS,
};

let dir: string;
let proxy: ReturnType<typeof Bun.serve>;
// What the credential proxy was asked, and how it answers a DELETE.
let asked: string[];
let deleteStatus: number;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "proxy-hub-"));
  asked = [];
  deleteStatus = 200;
  proxy = Bun.serve({
    port: 0,
    fetch(request) {
      asked.push(`${request.method} ${new URL(request.url).pathname}`);
      if (request.method === "DELETE")
        return Response.json(
          deleteStatus === 200
            ? { forgotten: true }
            : { error: deleteStatus === 404 ? "no_grant" : "not_agreed" },
          { status: deleteStatus },
        );
      // A key the person never connected: the proxy answers a new key, bound server or not.
      return Response.json({ publicKey: "ssh-ed25519 AAAANewKey builder" });
    },
  });
});

afterEach(async () => {
  await proxy.stop(true);
  await rm(dir, { recursive: true, force: true });
});

// A DigitalOcean with one server, which records every destroy.
function vendor(destroyed: string[]): Vendor {
  return {
    account: async () => ({ team: TEAM }),
    price: async () => CHOICE.monthly,
    find: async () => (destroyed.length === 0 ? [SERVER] : []),
    server: async () => (destroyed.length === 0 ? SERVER : undefined),
    create: async () => SERVER,
    destroy: async (id) => {
      destroyed.push(id);
    },
    settle: async () => {},
  };
}

// A fresh workspace: project values arrive with the assignment, and no key file is there.
function deps(assigned: Record<string, unknown>, destroyed: string[]): Deps {
  return {
    vendor: vendor(destroyed),
    hub: proxyHub({
      serverUrl: `http://127.0.0.1:${proxy.port}`,
      valuesFile: join(dir, "out", "values.json"),
      keyFile: join(dir, "out", "digitalocean-key.json"),
      assigned,
      newLabel: () => "builder-newlabel0000",
    }),
    clock: realClock,
    now: () => new Date(),
    hostKey: async () => {
      throw new Error("a bound server is never made again");
    },
    signal: new AbortController().signal,
  };
}

test("a republish with the key file gone never takes a bound server for an unbound one", async () => {
  const destroyed: string[] = [];
  const outcome = await createServer(
    deps(
      {
        "digitalocean.choice": CHOICE,
        "digitalocean.server": BOUND_NOTE,
        "publish.holding": HELD,
      },
      destroyed,
    ),
  );
  expect(outcome).toEqual({ ok: false, code: "key_lost" });
  expect(destroyed).toEqual([]);
  // The proxy would have answered a new key, which reads as unbound.
  expect(asked).toEqual([]);
});

test("a republish with a stale issued key file never takes a bound server for an unbound one", async () => {
  const keyFile = join(dir, "out", "digitalocean-key.json");
  await Bun.write(
    keyFile,
    JSON.stringify({
      publicKey: "ssh-ed25519 AAAAStale builder",
      label: LABEL,
      state: "issued",
    }),
  );
  const destroyed: string[] = [];
  const outcome = await createServer(
    deps(
      {
        "digitalocean.choice": CHOICE,
        "digitalocean.server": BOUND_NOTE,
        "publish.holding": HELD,
      },
      destroyed,
    ),
  );
  expect(outcome).toEqual({ ok: false, code: "key_lost" });
  expect(destroyed).toEqual([]);
  expect(asked).toEqual([]);
});

test("a DELETE the proxy answers 404 no_grant is a refusal, not a server already gone", async () => {
  deleteStatus = 404;
  const keyFile = join(dir, "out", "digitalocean-key.json");
  await Bun.write(
    keyFile,
    JSON.stringify({
      publicKey: "ssh-ed25519 AAAAKey builder",
      label: LABEL,
      state: "bound",
      address: ADDRESS,
    }),
  );
  const destroyed: string[] = [];
  const run = deps(
    {
      "digitalocean.choice": CHOICE,
      "digitalocean.server": BOUND_NOTE,
      "publish.release": RELEASE,
      "publish.holding": HELD,
      ...AGREED,
    },
    destroyed,
  );
  let refusal: unknown;
  try {
    await removeServer(run);
  } catch (error) {
    refusal = error;
  }
  expect(refusal).toBeInstanceOf(BuilderUnavailable);
  expect(asked).toEqual(["DELETE /"]);
  expect(await Bun.file(keyFile).exists()).toBe(true);
  expect(await Bun.file(join(dir, "out", "values.json")).exists()).toBe(false);
  expect(await run.hub.values(["digitalocean.server"])).toEqual({
    "digitalocean.server": BOUND_NOTE,
  });
});

test("a refused DELETE leaves the server on record while it still bills", async () => {
  deleteStatus = 403;
  const destroyed: string[] = [];
  const run = deps(
    {
      "digitalocean.choice": CHOICE,
      "digitalocean.server": BOUND_NOTE,
      "publish.release": RELEASE,
      "publish.holding": HELD,
      ...AGREED,
    },
    destroyed,
  );
  let refusal: unknown;
  try {
    await removeServer(run);
  } catch (error) {
    refusal = error;
  }
  expect(refusal).toBeInstanceOf(BuilderUnavailable);
  expect(asked).toEqual(["DELETE /"]);
  // The refusal comes before the sequence's record call, so nothing was cleared and the next
  // removal finishes the job.
  expect(await Bun.file(join(dir, "out", "values.json")).exists()).toBe(false);
  expect(await run.hub.values(["digitalocean.server"])).toEqual({
    "digitalocean.server": BOUND_NOTE,
  });
});

test("a proxy 404 no_grant on DELETE /v2/droplets/700 is Builder failing, not a droplet already gone", async () => {
  const droplet = {
    id: 700,
    name: LABEL,
    status: "active",
    networks: { v4: [{ ip_address: ADDRESS, type: "public" }] },
  };
  const calls: string[] = [];
  const api = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      calls.push(`${request.method} ${pathname}`);
      if (request.method === "DELETE")
        return Response.json({ error: "no_grant" }, { status: 404 });
      if (pathname === "/v2/account")
        return Response.json({
          account: {
            status: "active",
            team: { uuid: TEAM.id, name: TEAM.name },
          },
        });
      if (pathname === "/v2/droplets/700") return Response.json({ droplet });
      return Response.json({ droplets: [droplet] });
    },
  });
  const keyFile = join(dir, "out", "digitalocean-key.json");
  await Bun.write(
    keyFile,
    JSON.stringify({
      publicKey: "ssh-ed25519 AAAAKey builder",
      label: LABEL,
      state: "bound",
      address: ADDRESS,
    }),
  );
  try {
    const run = deps(
      {
        "digitalocean.choice": CHOICE,
        "digitalocean.server": BOUND_NOTE,
        "publish.release": RELEASE,
        "publish.holding": HELD,
        ...AGREED,
      },
      [],
    );
    run.vendor = digitalOcean({
      capabilities: {
        resolve: () => ({
          resolve: async () => ({
            kind: "http",
            fetch: proxyFetch(`http://127.0.0.1:${api.port}`),
          }),
        }),
      },
      handle: "digitalocean",
      signal: run.signal,
      sleep: async () => {},
    });
    let refusal: unknown;
    try {
      await removeServer(run);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(BuilderUnavailable);
    expect(calls).toContain("DELETE /v2/droplets/700");
    expect(await Bun.file(keyFile).exists()).toBe(true);
    expect(await Bun.file(join(dir, "out", "values.json")).exists()).toBe(
      false,
    );
  } finally {
    await api.stop(true);
  }
});

test("a legacy { id, name, team, key, address } note with the key file gone still reaches DigitalOcean on removal", async () => {
  const destroyed: string[] = [];
  const run = deps(
    {
      "digitalocean.choice": CHOICE,
      "digitalocean.server": {
        id: 700,
        name: LABEL,
        team: TEAM,
        key: "ssh-ed25519 AAAAOld builder",
        address: ADDRESS,
      },
      "publish.release": RELEASE,
      "publish.holding": HELD,
      ...AGREED,
    },
    destroyed,
  );
  expect(await removeServer(run)).toEqual({ ok: true });
  // Reading the note as no server would have cleared the record without this call.
  expect(destroyed).toEqual(["700"]);
  expect(asked).toEqual(["DELETE /"]);
});

test("a legacy { id, name, team, key, address } note on a renamed droplet is not_ours and never clears", async () => {
  const keyFile = join(dir, "out", "digitalocean-key.json");
  await Bun.write(
    keyFile,
    JSON.stringify({
      publicKey: "ssh-ed25519 AAAAKey builder",
      label: LABEL,
      state: "bound",
      address: ADDRESS,
    }),
  );
  const destroyed: string[] = [];
  const run = deps(
    {
      "digitalocean.choice": CHOICE,
      "digitalocean.server": {
        id: 700,
        name: LABEL,
        team: TEAM,
        key: "ssh-ed25519 AAAAOld builder",
        address: ADDRESS,
      },
      "publish.release": RELEASE,
      "publish.holding": HELD,
      ...AGREED,
    },
    destroyed,
  );
  // Only the recorded id still finds the droplet: the person renamed it, so a name search is empty.
  run.vendor = {
    ...run.vendor,
    find: async () => [],
    server: async (id) =>
      id === "700" ? { ...SERVER, name: "renamed-by-person" } : undefined,
  };
  expect(await removeServer(run)).toEqual({ ok: false, code: "not_ours" });
  expect(destroyed).toEqual([]);
  expect(asked).toEqual([]);
  expect(await Bun.file(keyFile).exists()).toBe(true);
  expect(await Bun.file(join(dir, "out", "values.json")).exists()).toBe(false);
});
