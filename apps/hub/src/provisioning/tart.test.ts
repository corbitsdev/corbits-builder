import { afterAll, expect, test } from "bun:test";
import {
  connectOrchard,
  OrchardError,
  OrchardUnreachableError,
  type OrchardEngine,
} from "./orchard-engine.ts";
import { createTartSidecarProvisioner, tartVmName } from "./tart.ts";

const ENSURE = {
  allocationId: "alloc_1",
  generation: 2,
  tenantId: "t",
  anchorRunId: "r",
  sidecarId: "sc_1",
  token: "it's a token",
  hubWebSocketUrl: "ws://127.0.0.1:8000/api/sidecars/ws",
};
const NAME = tartVmName("hub1", "alloc_1", 2, "sc_1");
const OLDER = tartVmName("hub1", "alloc_1", 1, "sc_0");

type Sent = { method: string; path: string; body?: unknown };

function provisionerWith(answer: (sent: Sent) => unknown) {
  const sent: Sent[] = [];
  const orchard: OrchardEngine = {
    url: "http://127.0.0.1:6120",
    async request(method, path, opts) {
      const request = { method, path, body: opts?.body };
      sent.push(request);
      return answer(request);
    },
  };
  const provisioner = createTartSidecarProvisioner({
    orchard,
    hubId: "hub1",
    image: "corbits-sidecar-macos",
    bunPath: "/Users/admin/.bun/bin/bun",
    root: { hub: "/app", sidecar: "/Users/me/it's here" },
    adapterManifest: [
      {
        provider: "anthropic",
        specifier: "file:///app/apps/hub/src/inference/anthropic.ts",
        export: "createAnthropicAdapter",
      },
    ],
    sshAllowPrivateAddresses: false,
    hubWebSocketUrl: "ws://192.168.66.1:8000/api/sidecars/ws",
    log: () => {},
  });
  return { provisioner, sent };
}

function emptyListThen(answer: () => unknown) {
  return ({ method }: Sent) => {
    if (method === "GET") return [];
    return answer();
  };
}

test("ensure creates one guest whose startup script starts the sidecar from its own checkout", async () => {
  const { provisioner, sent } = provisionerWith(emptyListThen(() => ({})));
  expect(await provisioner.ensure(ENSURE)).toEqual({
    kind: "accepted",
    externalRef: NAME,
  });
  // Orchard keeps names to 63 letters, digits and dashes.
  expect(NAME).toMatch(/^[a-z0-9-]{1,63}$/);
  expect(sent.find((request) => request.method === "POST")).toMatchObject({
    path: "/vms",
    body: {
      name: NAME,
      image: "corbits-sidecar-macos",
      startup_script: {
        transport: "tart-guest-agent",
        script_content: [
          `export PATH='/Users/admin/.bun/bin':"$PATH"`,
          `cd '/Users/me/it'\\''s here/vendor/interchange'`,
          `exec '/Users/admin/.bun/bin/bun' --conditions=intx-src apps/sidecar/src/index.ts`,
        ].join("\n"),
        env: {
          HUB_WS_URL: "ws://192.168.66.1:8000/api/sidecars/ws",
          SIDECAR_ID: "sc_1",
          SIDECAR_TOKEN: "it's a token",
          SIDECAR_ADAPTER_MANIFEST: JSON.stringify([
            {
              provider: "anthropic",
              specifier:
                "file:///Users/me/it's%20here/apps/hub/src/inference/anthropic.ts",
              export: "createAnthropicAdapter",
            },
          ]),
        },
      },
    },
  });
});

test.each([
  {
    name: "rejects when Orchard does not answer",
    answer: (): unknown => {
      throw new OrchardUnreachableError("down");
    },
    result: { kind: "rejected", code: "tart_unavailable", retryable: false },
    posts: 0,
  },
  {
    name: "rejects when Orchard refuses the account",
    answer: (): unknown => {
      throw new OrchardError(401, "no");
    },
    result: { kind: "rejected", code: "tart_unauthorized", retryable: false },
    posts: 0,
  },
  {
    name: "accepts a guest an earlier attempt created",
    answer: emptyListThen(() => {
      throw new OrchardError(409, "exists");
    }),
    result: { kind: "accepted", externalRef: NAME },
    posts: 1,
  },
  {
    name: "accepts the guest it already runs",
    answer: () => [{ name: NAME, status: "running" }],
    result: { kind: "accepted", externalRef: NAME },
    posts: 0,
  },
  {
    name: "rejects a generation older than one it runs",
    answer: () => [{ name: tartVmName("hub1", "alloc_1", 3, "sc_3") }],
    result: { kind: "rejected", code: "stale_generation", retryable: false },
    posts: 0,
  },
])("ensure $name", async ({ answer, result, posts }) => {
  const { provisioner, sent } = provisionerWith(answer);
  expect(await provisioner.ensure(ENSURE)).toMatchObject(result);
  expect(sent.filter((request) => request.method === "POST")).toHaveLength(
    posts,
  );
});

test("ensure throws when the create fails, since the guest may exist", async () => {
  const error = new OrchardError(500, "boom");
  const { provisioner } = provisionerWith(
    emptyListThen(() => {
      throw error;
    }),
  );
  await expect(provisioner.ensure(ENSURE)).rejects.toBe(error);
});

test("destroy deletes this hub's guests up to the generation and leaves others", async () => {
  const listed = [
    { name: OLDER, status: "running" },
    { name: NAME, status: "running" },
    { name: tartVmName("hub2", "alloc_1", 1, "sc_0"), status: "running" },
    { name: "someone-elses-vm", status: "running" },
  ];
  const { provisioner, sent } = provisionerWith(({ method, path }) => {
    if (method !== "DELETE") return [...listed];
    listed.splice(
      listed.findIndex((vm) => `/vms/${vm.name}` === path),
      1,
    );
    return null;
  });
  expect(
    await provisioner.destroy({
      allocationId: "alloc_1",
      generation: 2,
      sidecarId: "sc_1",
    }),
  ).toEqual({ kind: "destroyed", cleanup: "confirmed" });
  expect(
    sent
      .filter((request) => request.method === "DELETE")
      .map((request) => request.path),
  ).toEqual([`/vms/${OLDER}`, `/vms/${NAME}`]);
});

const server = Bun.serve({
  port: 0,
  fetch(request) {
    return Response.json({
      authorization: request.headers.get("authorization"),
      path: new URL(request.url).pathname,
    });
  },
});
afterAll(() => server.stop(true));

test("the client sends the service account as basic auth under /v1", async () => {
  const orchard = connectOrchard(`http://127.0.0.1:${String(server.port)}`, {
    name: "hub",
    token: "secret",
  });
  expect(await orchard.request("GET", "/controller/info")).toEqual({
    authorization: `Basic ${btoa("hub:secret")}`,
    path: "/v1/controller/info",
  });
});
