import { expect, test } from "bun:test";
import { Hono, type MiddlewareHandler } from "hono";
import type { TenantEnv } from "@intx/hub-api";
import type { Checks } from "../plugins/checks.ts";
import { projectFacts } from "../plugins/facts.ts";
import { ProjectError } from "../projects/errors.ts";
import { mountArtifactRoutes } from "./routes.ts";
import type { createArtifactService } from "./service.ts";

type ArtifactService = ReturnType<typeof createArtifactService>;

const signedIn: MiddlewareHandler<TenantEnv> = async (c, next) => {
  const at = new Date();
  c.set("tenant", {
    id: "tenant-1",
    name: "Tenant",
    slug: "tenant",
    domain: "tenant.test",
    parentId: null,
    config: {},
    createdAt: at,
    updatedAt: at,
  });
  c.set("principal", {
    id: "principal-1",
    tenantId: "tenant-1",
    kind: "user",
    refId: "user-1",
    status: "active",
    createdAt: at,
    updatedAt: at,
  });
  await next();
};

// The artifact routes over a project following a build plan whose user manual is filed and a publish
// plan that has not published, with the filed documents only in what the checks read.
function hub(withChecks: boolean) {
  const app = new Hono<TenantEnv>();
  app.onError((error, c) => {
    if (error instanceof ProjectError)
      return c.json({ code: error.code }, error.status);
    throw error;
  });
  app.use("*", signedIn);
  const listed = {
    artifacts: [
      {
        artifactId: "manual-1",
        kind: "user_manual",
        title: "User manual",
        version: 1,
        sha256: "0".repeat(64),
        filedAt: "2026-11-18T10:00:00.000Z",
      },
    ],
    preferences: {},
  };
  const service = {
    projectFollowing: async () => ["build-web-app", "publish-to-server"],
    list: async () => {
      throw new Error(
        "the Following route reads the documents the checks read",
      );
    },
  } satisfies Pick<ArtifactService, "projectFollowing" | "list">;
  const checks = {
    latest: async () => ({
      records: [],
      appVersion: undefined,
      listed,
      facts: projectFacts({
        artifacts: listed.artifacts,
        preferences: listed.preferences,
        checks: [],
      }),
    }),
  } satisfies Pick<Checks, "latest">;
  // The neighboring artifact-route tests do the same: the routes take the whole artifact service.
  mountArtifactRoutes(app, service as unknown as ArtifactService, {
    answer: async () => {},
    checks: withChecks ? checks : undefined,
  });
  return app;
}

test("the project follows only the ready-made plans whose ending fact does not hold", async () => {
  const response = await hub(true).request("/project-1/following");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ following: ["publish-to-server"] });
});

test("without checks the hub cannot say which plans the project follows", async () => {
  const response = await hub(false).request("/project-1/following");
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ code: "following_unavailable" });
});
