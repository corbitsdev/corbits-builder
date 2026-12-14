/**
 * The tenant's credentials and its model connections, in
 * the shapes the web reads: pages are `{ data, nextCursor }` and a refusal is
 * `{ error: { code, message } }`. Secrets go in and never come out. A person's own server keys are
 * here too, in the hub's refusal shape the plugin screens read.
 */
import { type } from "arktype";
import { Hono, type Context } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import {
  createVault,
  CredentialNameTakenError,
  InvalidCredentialMaterialError,
  type CredentialCipher,
  type StoredCredential,
} from "@corbits-builder/credential-vault";
import {
  CredentialKey,
  CredentialResponse,
  PersonServerKeyRefusal,
  PersonServerKeyState,
  ServerAddress,
  ServerKeyIssue,
  paginatedSchema,
} from "@corbits-builder/schemas/settings";
import type { PluginCredential } from "@corbits-builder/plugin-host/catalog";
import {
  actorOf,
  allows,
  assertAllowed,
  requireGrant,
  tenantChainIds,
  type AccessEnv,
} from "../access/index.ts";
import { credentialRefusal } from "../config/settings.ts";
import type { Database } from "../db/index.ts";
import { RequestError } from "../http/errors.ts";
import { tenantRefusal } from "../http/refusal.ts";
import { body, security } from "../http/route-parts.ts";
import {
  connectionResponse,
  createConnection,
  credentialInUse,
  removeConnection,
  updateConnection,
  visibleConnections,
} from "./model-providers.ts";
import {
  credentialResponse,
  DESCRIPTION_KEY,
  keyMaterial,
} from "./providers.ts";
import type { ServerKeys } from "./server-keys.ts";

// A key is saved with the origin it may be sent to and how it is sent there. A new key replaces the
// whole of what was held, so where a held key goes never changes without the key itself.
const CredentialCreate = CredentialKey.and({
  name: "string > 0",
  "description?": "string",
});
const CredentialPatch = type({
  "key?": CredentialKey,
  "status?": "'active' | 'revoked'",
  "description?": "string",
});
const ConnectionCreate = type({
  name: "string > 0",
  plugin: "string > 0",
  baseURL: "string > 0",
  "credentialId?": "string | null",
});
const ConnectionPatch = type({
  "name?": "string > 0",
  "baseURL?": "string > 0",
  "credentialId?": "string | null",
  "disabled?": "boolean",
});

const Credentials = paginatedSchema(CredentialResponse);

const json = <T>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const refusal = { description: "`{ error: { code, message } }`" };

async function parsed<T>(
  c: Context,
  validate: (raw: unknown) => T | type.errors,
): Promise<T> {
  const input = validate(await body(c));
  if (input instanceof type.errors)
    throw new RequestError(400, "invalid_request");
  return input;
}

export function createCredentialRoutes(deps: {
  db: Database["db"];
  cipher: CredentialCipher;
}) {
  const { db, cipher } = deps;
  const vault = createVault({ db, cipher });
  const app = new Hono<AccessEnv>();
  app.onError((error, c) => {
    if (error instanceof RequestError)
      return tenantRefusal(
        c,
        error.status,
        error.code,
        credentialRefusal(error.code),
      );
    throw error;
  });

  const tenantOf = (c: Context<AccessEnv>) => actorOf(c).tenantId;
  const chainOf = (c: Context<AccessEnv>) => tenantChainIds(db, tenantOf(c));
  // A credential of the path's tenant itself; one up the chain is not found here.
  async function own(
    c: Context<AccessEnv>,
    id: string,
  ): Promise<StoredCredential> {
    const stored = await vault.get(id);
    if (stored?.tenantId !== tenantOf(c))
      throw new RequestError(404, "credential_not_found");
    return stored;
  }

  app.get(
    "/credentials",
    describeRoute({
      tags: ["Credentials"],
      operationId: "listCredentials",
      security,
      responses: {
        200: json(
          "The tenant's own credentials, one page",
          resolver(Credentials),
        ),
      },
    }),
    async (c) => {
      assertAllowed(c, "credential:*", "read");
      const limit = Number(c.req.query("limit") ?? "") || undefined;
      const cursor = c.req.query("cursor");
      const page = await vault.list(tenantOf(c), {
        ...(cursor === undefined ? {} : { cursor }),
        ...(limit === undefined ? {} : { limit }),
      });
      return c.json({
        data: page.data.map(credentialResponse),
        nextCursor: page.nextCursor,
      });
    },
  );

  app.post(
    "/credentials",
    describeRoute({
      tags: ["Credentials"],
      operationId: "createCredential",
      description:
        "Saves a key for the tenant, pinned to the origin it may be sent to, with how it is sent there. The key is sealed and never answered.",
      security,
      responses: {
        201: json(
          "The credential, without its key",
          resolver(CredentialResponse),
        ),
        400: refusal,
        409: refusal,
      },
    }),
    async (c) => {
      assertAllowed(c, "credential:*", "create");
      const input = await parsed(c, CredentialCreate);
      const { material, metadata } = keyMaterial(input);
      try {
        const stored = await vault.put({
          tenantId: tenantOf(c),
          name: input.name,
          material,
          metadata: {
            ...metadata,
            ...(input.description === undefined
              ? {}
              : { [DESCRIPTION_KEY]: input.description }),
          },
        });
        return c.json(credentialResponse(stored), 201);
      } catch (error) {
        if (error instanceof CredentialNameTakenError)
          throw new RequestError(409, "credential_name_taken");
        if (error instanceof InvalidCredentialMaterialError)
          throw new RequestError(400, "invalid_request");
        throw error;
      }
    },
  );

  app.get(
    "/credentials/resolve/:name",
    describeRoute({
      tags: ["Credentials"],
      operationId: "resolveCredential",
      description:
        "The credential of this name nearest the tenant along its chain, whatever its status: its own, else its workspace's, else the install's. A run resolves only an active one; this answers an expired or revoked one too, so the person sees it signed out and replaces it in place.",
      security,
      responses: {
        200: json(
          "The credential, without its key",
          resolver(CredentialResponse),
        ),
        404: refusal,
      },
    }),
    async (c) => {
      assertAllowed(c, "credential:*", "read");
      const name = c.req.param("name") ?? "";
      for (const tenantId of await chainOf(c)) {
        const stored = await vault.named(tenantId, name);
        if (stored) return c.json(credentialResponse(stored));
      }
      throw new RequestError(404, "credential_not_found");
    },
  );

  app.get(
    "/credentials/:id",
    describeRoute({
      tags: ["Credentials"],
      operationId: "readCredential",
      security,
      responses: {
        200: json(
          "The credential, without its key",
          resolver(CredentialResponse),
        ),
        404: refusal,
      },
    }),
    async (c) => {
      const id = c.req.param("id") ?? "";
      assertAllowed(c, `credential:${id}`, "read");
      return c.json(credentialResponse(await own(c, id)));
    },
  );

  app.patch(
    "/credentials/:id",
    describeRoute({
      tags: ["Credentials"],
      operationId: "updateCredential",
      description:
        "Puts a new key in the credential, pinned to the origin given and sent as given, or revokes or reactivates it.",
      security,
      responses: {
        200: json(
          "The credential, without its key",
          resolver(CredentialResponse),
        ),
        400: refusal,
        404: refusal,
      },
    }),
    async (c) => {
      const id = c.req.param("id") ?? "";
      assertAllowed(c, `credential:${id}`, "manage");
      const input = await parsed(c, CredentialPatch);
      const stored = await own(c, id);
      // A server key or a sign-in is replaced by connecting or signing in again, never by typing.
      if (
        input.key !== undefined &&
        (stored.kind === "ssh" || stored.kind === "oauth")
      )
        throw new RequestError(400, "credential_kind_unsupported");
      const replaced = input.key && keyMaterial(input.key);
      let metadata = stored.metadata;
      if (replaced) metadata = { ...metadata, ...replaced.metadata };
      if (input.description !== undefined)
        metadata = { ...metadata, [DESCRIPTION_KEY]: input.description };
      // The key and the origin its metadata pins it to change together, or not at all.
      await db.transaction(async (tx) => {
        const inTx = createVault({ db: tx, cipher });
        if (replaced) {
          try {
            await inTx.replaceMaterial(id, replaced.material);
          } catch (error) {
            if (error instanceof InvalidCredentialMaterialError)
              throw new RequestError(400, "invalid_request");
            throw error;
          }
        }
        if (metadata !== stored.metadata) await inTx.setMetadata(id, metadata);
        if (input.status !== undefined) await inTx.setStatus(id, input.status);
      });
      return c.json(credentialResponse(await own(c, id)));
    },
  );

  app.delete(
    "/credentials/:id",
    describeRoute({
      tags: ["Credentials"],
      operationId: "deleteCredential",
      security,
      responses: {
        204: { description: "Deleted" },
        404: refusal,
        409: refusal,
      },
    }),
    async (c) => {
      const id = c.req.param("id") ?? "";
      assertAllowed(c, `credential:${id}`, "manage");
      await own(c, id);
      if (await credentialInUse(db, id))
        throw new RequestError(409, "credential_in_use");
      await vault.remove(id);
      return c.body(null, 204);
    },
  );

  app.get(
    "/catalog/providers",
    describeRoute({
      tags: ["Credentials"],
      operationId: "listModelProviders",
      description:
        "The model connections the tenant's runs see: its own, then those of the tenants above it, a nearer one shadowing one of the same name.",
      security,
      responses: { 200: { description: "Every visible connection, one page" } },
    }),
    async (c) => {
      assertAllowed(c, "model-provider:*", "read");
      const visible = (await visibleConnections(db, await chainOf(c)))
        .filter((row) =>
          allows(c.get("grants"), `model-provider:${row.id}`, "read"),
        )
        .map(connectionResponse);
      return c.json({ data: visible, nextCursor: null });
    },
  );

  app.post(
    "/catalog/providers",
    describeRoute({
      tags: ["Credentials"],
      operationId: "createModelProvider",
      security,
      responses: {
        201: { description: "The connection" },
        400: refusal,
        404: refusal,
        409: refusal,
      },
    }),
    async (c) => {
      assertAllowed(c, "model-provider:*", "create");
      const input = await parsed(c, ConnectionCreate);
      const created = await createConnection(
        db,
        vault,
        await chainOf(c),
        input,
      );
      return c.json(connectionResponse(created), 201);
    },
  );

  app.patch(
    "/catalog/providers/:id",
    describeRoute({
      tags: ["Credentials"],
      operationId: "updateModelProvider",
      security,
      responses: { 200: { description: "The connection" }, 404: refusal },
    }),
    async (c) => {
      const id = c.req.param("id") ?? "";
      assertAllowed(c, `model-provider:${id}`, "manage");
      const input = await parsed(c, ConnectionPatch);
      const updated = await updateConnection(
        db,
        vault,
        await chainOf(c),
        id,
        input,
      );
      return c.json(connectionResponse(updated));
    },
  );

  app.delete(
    "/catalog/providers/:id",
    describeRoute({
      tags: ["Credentials"],
      operationId: "deleteModelProvider",
      security,
      responses: { 204: { description: "Deleted" }, 404: refusal },
    }),
    async (c) => {
      const id = c.req.param("id") ?? "";
      assertAllowed(c, `model-provider:${id}`, "manage");
      await removeConnection(db, tenantOf(c), id);
      return c.body(null, 204);
    },
  );

  return app;
}

const personRefusal = (description: string) => ({
  description,
  content: {
    "application/json": { schema: resolver(PersonServerKeyRefusal) },
  },
});
const keyState = (description: string) => ({
  description,
  content: {
    "application/json": { schema: resolver(PersonServerKeyState) },
  },
});
const notAllowed = {
  description: "May not save a key to a server in this tenant",
};

/**
 * The routes a person uses to connect their own server from the plugin's screen. The hub gives them
 * a key and proves it on the server they name, as it does for a run, so the browser never has a
 * private key.
 */
export function createPersonServerKeyRoutes(deps: {
  serverKeys: ServerKeys;
  credentials: readonly PluginCredential[];
}) {
  const { serverKeys } = deps;
  const routes = new Hono<AccessEnv>();
  // Only someone who may save a server key here can have the hub make one or dial a server.
  routes.use(
    "/server-keys/*",
    requireGrant("provider:*", "create"),
    requireGrant("credential:*", "create"),
  );

  // The person's key in the tenant's project, under a server key name that an installed plugin
  // declares for a person to connect. A person can never make or replace a key the hub makes for a
  // plugin's runs.
  async function owner(c: Context<AccessEnv>) {
    const name = c.req.param("name") ?? "";
    if (
      !deps.credentials.some(
        (declared) =>
          declared.name === name &&
          declared.sends === "ssh" &&
          !declared.provisioned,
      )
    )
      throw new RequestError(404, "server_key_unknown");
    return {
      owner: await serverKeys.personOwner(actorOf(c).tenantId),
      name,
    };
  }

  routes.get(
    "/server-keys/:name/key",
    describeRoute({
      tags: ["Credentials"],
      operationId: "readServerKey",
      description:
        "A person reads the server their project is connected to under this credential name, with the public half of its key, or else the key they were given to connect one, without the hub making one. While a key for another server waits to be connected, the server connected before is the one read.",
      security,
      responses: {
        200: keyState(
          "The connected server's address and key, or the key issued",
        ),
        403: notAllowed,
        404: personRefusal(
          "No installed plugin declares a server key a person connects under that name, or no key is connected or issued",
        ),
        409: personRefusal("The tenant is no project's"),
      },
    }),
    async (c) => {
      const { owner: of, name } = await owner(c);
      return c.json(await serverKeys.personHeld(of, name));
    },
  );
  routes.post(
    "/server-keys/:name/key",
    describeRoute({
      tags: ["Credentials"],
      operationId: "issueServerKey",
      description:
        "A person asks for the key to connect their own server with under this credential name. The hub makes an Ed25519 key pair and answers its public half, to give the hosting provider; the private half is never answered. Until the key is connected, every ask answers the same key, unless fresh asks for a new one. Once one is connected, the next ask makes the key for another server, and the connected one keeps working until that is connected.",
      security,
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(ServerKeyIssue) } },
      },
      responses: {
        200: keyState("The key's public half and label, issued"),
        400: personRefusal("Not an ask for a key"),
        403: notAllowed,
        404: personRefusal(
          "No installed plugin declares a server key a person connects under that name",
        ),
        409: personRefusal("The tenant is no project's"),
      },
    }),
    async (c) => {
      const { owner: of, name } = await owner(c);
      const input = ServerKeyIssue(await body(c));
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_issue");
      return c.json(await serverKeys.issue(of, name, input));
    },
  );
  routes.post(
    "/server-keys/:name/bind",
    describeRoute({
      tags: ["Credentials"],
      operationId: "connectServerKey",
      description:
        "A person connects their own server with the key they were given: host is the server's IP address or host name, as their hosting provider shows it. The hub reads the host key the server presents, signs in with the key pinned to it, runs one command that changes nothing, and only then saves the key as the plugin's ssh credential in the project, in place of any key saved under the name before, and forgets its own copy of the private half.",
      security,
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(ServerAddress) } },
      },
      responses: {
        200: keyState("The key as now connected, with the server's address"),
        400: personRefusal("Not a server address"),
        403: notAllowed,
        404: personRefusal(
          "No installed plugin declares a server key a person connects under that name",
        ),
        409: personRefusal(
          "The tenant is no project's, or no key is waiting to be connected under this name",
        ),
        422: personRefusal(
          "A loopback or private address, which this hub is not set to reach",
        ),
        502: personRefusal(
          "The server did not answer, or did not accept the key yet: once the key is on the server, asking again succeeds",
        ),
      },
    }),
    async (c) => {
      const { owner: of, name } = await owner(c);
      const input = ServerAddress(await body(c));
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_address");
      return c.json(await serverKeys.connect(of, name, input));
    },
  );
  return routes;
}
