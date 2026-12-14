// The Core node in the hub's process: Core's hub on the Postgres stores,
// RunControl over its operator API, and the executor binding for workers.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createHubClient } from "@corbits-experimental/core-client";
import { createHub, type ExecutorToken } from "@corbits-experimental/core-hub";
import { createRunControl } from "./control.ts";
import type { Node, RunId, WorkerEndpoint } from "./types.ts";
import { operatorTokens } from "./operator-token.ts";
import { openCoreStores } from "./stores.ts";

export type NodeOptions = {
  readonly databaseUrl: string;
  /** The Postgres schema Core's relations live in: "core". */
  readonly schema: string;
  /** `sha256` is the token's SHA-256 digest in hex. */
  readonly workerTokens: readonly { id: string; sha256: string }[];
  onError(error: unknown, runId?: RunId): void;
};

// The executor binding's routes, wherever the host mounts them: a port's
// operation, or a work operation.
const BINDING = /\/((?:ports\/[^/]+|work)\/[^/]+)$/u;

// Core spells a digest `sha256-<hex>`.
const coreDigest = (hex: string): string => `sha256-${hex}`;

const digestOf = (token: string): string =>
  coreDigest(createHash("sha256").update(token).digest("hex"));

const notFound = (): Response =>
  Response.json({ error: "not found" }, { status: 404 });

export async function createNode(options: NodeOptions): Promise<Node> {
  const { workerTokens, onError } = options;
  const stores = await openCoreStores(options);
  const operators = operatorTokens();
  // The embedded worker's credential, minted per process so two hub
  // processes' workers are told apart in leases and in the log.
  const embedded = {
    id: `embedded-${randomBytes(4).toString("hex")}`,
    token: randomBytes(32).toString("base64url"),
  };
  const workers = workerTokens.map((worker) => ({
    id: worker.id,
    digest: Buffer.from(coreDigest(worker.sha256)),
  }));
  const executors: ExecutorToken[] = [
    { id: embedded.id, token: embedded.token, serves: ["*"] },
    ...workerTokens.map((worker) => ({
      id: worker.id,
      sha256: coreDigest(worker.sha256),
      serves: ["*"],
    })),
  ];
  const served = await (async () => {
    try {
      return createHub({
        ports: stores.ports,
        tokens: { executor: executors },
        authenticate: ({ token }) =>
          token === undefined ? undefined : operators.caller(token),
        onError,
      });
    } catch (error) {
      await stores.close();
      throw error;
    }
  })();
  const control = createRunControl({
    clientFor: (actor) =>
      createHubClient(served.connect(operators.mint(actor))),
  });

  return {
    control,
    binding: async (request) => {
      const route = BINDING.exec(new URL(request.url).pathname)?.[1];
      if (route === undefined) return notFound();
      return served.fetch(new Request(`http://localhost/${route}`, request));
    },
    // The embedded worker's requests go to the hub as calls, never a socket.
    connect: (): WorkerEndpoint => served.connect(embedded.token),
    leaseHolder: async (runId) =>
      (await stores.ports.lease.holder({ runId }))?.executorId,
    workerOf: (token) => {
      const presented = Buffer.from(digestOf(token));
      let id: string | undefined;
      // Every digest is compared, so timing does not tell which matched.
      for (const worker of workers) {
        const same =
          worker.digest.length === presented.length &&
          timingSafeEqual(worker.digest, presented);
        id = same && id === undefined ? worker.id : id;
      }
      return id;
    },
    [Symbol.asyncDispose]: async () => {
      await served[Symbol.asyncDispose]();
      await stores.close();
    },
  };
}
