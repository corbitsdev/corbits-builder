import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { createProductApiClient } from "@corbits-builder/client";
import * as actualTransport from "./transport.ts";
import { credentialFields, hubStub } from "./hub-stub.testing.ts";

let stub: ReturnType<typeof hubStub>;
beforeEach(() => {
  stub = hubStub();
});

const realTransport = { ...actualTransport };
mock.module("./transport.ts", () => ({
  ...realTransport,
  productClient: () =>
    createProductApiClient({
      baseUrl: "http://builder.test",
      fetch: (request) => stub.fetch(request),
    }),
}));
afterAll(() => {
  mock.module("./transport.ts", () => realTransport);
});

const { revokeCredential, screenCredentials } =
  await import("./credentials.ts");
const credentials = screenCredentials({ project: "p1", workspace: "ws" });

test("an API key is saved in the project, sent as its plugin declares", async () => {
  await credentials.apiKey.save(
    "project",
    "exa",
    { origin: "https://api.exa.ai", sends: { header: "x-api-key" } },
    "KEY",
  );
  expect(stub.credentials).toMatchObject([
    {
      tenantId: "p1",
      name: "plugin.exa",
      kind: "http-header",
      origin: "https://api.exa.ai",
      sends: { header: "x-api-key" },
      secret: "KEY",
    },
  ]);
});

test("saving a key where the project holds one puts it in that credential, active again", async () => {
  stub.credentials.push({
    id: "project-key",
    tenantId: "p1",
    name: "plugin.exa",
    kind: "http",
    origin: "https://api.exa.ai",
    address: null,
    status: "revoked",
    ...credentialFields,
  });
  await credentials.apiKey.save(
    "project",
    "exa",
    { origin: "https://api.exa.ai", sends: "bearer" },
    "NEW",
  );
  expect(stub.credentials).toMatchObject([
    { id: "project-key", status: "active", secret: "NEW" },
  ]);
});

test("revoking a credential deletes it", async () => {
  stub.credentials.push({
    id: "server-key",
    tenantId: "p1",
    name: "plugin.server",
    kind: "ssh",
    origin: null,
    address: "ssh://203.0.113.5:22",
    status: "active",
    ...credentialFields,
  });
  await revokeCredential("p1", "server-key");

  expect(stub.credentials).toEqual([]);
});

test("a refused call rejects with only the refusal's code, and a server key never issued reads as none", async () => {
  expect(await credentials.serverKey.held("server")).toBeUndefined();

  stub.serverKeys.refusal = { status: 422, code: "server_unreachable" };
  await expect(
    credentials.serverKey.connect("server", { host: "203.0.113.5" }),
  ).rejects.toThrow(new Error("server_unreachable"));

  // The credential routes name their refusals under `error`.
  await expect(revokeCredential("p1", "missing")).rejects.toThrow(
    new Error("not_found"),
  );
});
