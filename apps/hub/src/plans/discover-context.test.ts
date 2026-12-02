import { expect, test } from "bun:test";
import { type } from "arktype";
import { Hono } from "hono";
import type { TenantEnv } from "@intx/hub-api";
import {
  DiscoverContext,
  type StoredPlanStep,
} from "@corbits-builder/schemas/plan";
import type { ArtifactList } from "@corbits-builder/schemas/artifact";
import { ProjectError } from "../projects/errors.ts";
import { CATALOG, READY_PLANS, SELECTIONS } from "../plugins/catalog.ts";
import type { Checks } from "../plugins/checks.ts";
import { createPlanService } from "./service.ts";
import { mountPlanRoutes } from "./routes.ts";

const ErrorBody = type({ code: "string", "+": "ignore" });

function emptyArtifacts(
  artifacts: ArtifactList["artifacts"] = [],
): ArtifactList {
  return {
    artifacts,
    inFlight: [],
    failed: [],
    awaitingApproval: [],
    appBuilt: false,
    preferences: {},
    preferenceGuidance: [],
  };
}

function buildDiscoverApp(options?: {
  delayMs?: number;
  following?: string[];
  manages?: boolean;
  storedValues?: Record<string, unknown>;
  artifacts?: ArtifactList["artifacts"];
  planSteps?: StoredPlanStep[];
  includeChecks?: boolean;
}) {
  const delayMs = options?.delayMs ?? 0;
  let inFlight = 0;
  let maxInFlight = 0;
  let stepRunsCalls = 0;
  const track = async <T>(result: T): Promise<T> => {
    inFlight += 1;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    if (delayMs > 0) await Bun.sleep(delayMs);
    inFlight -= 1;
    return result;
  };

  const app = new Hono<TenantEnv>();
  app.use("*", async (c, next) => {
    c.set("tenant", { id: "t-1", parentId: null } as never);
    c.set("principal", { id: "p-1", kind: "agent" } as never);
    await next();
  });
  app.onError((error, c) => {
    if (error instanceof ProjectError)
      return c.json({ code: error.code, ...error.details }, error.status);
    throw error;
  });

  const listed = emptyArtifacts(options?.artifacts ?? []);
  const state = {
    styles: undefined,
    stored: options?.storedValues ?? {},
    materials: [],
  };
  const artifacts = {
    list: () => track(listed),
    projectFollowing: () => track(options?.following ?? []),
    projectState: () => track(state),
    stepRuns: async () => {
      stepRunsCalls += 1;
      return [];
    },
    managesProject: () => track(options?.manages ?? true),
    coordinatorTurn: async () => "idle" as const,
    runs: async () => [],
    stopRun: async () => undefined,
  };
  let checks: Checks | undefined;
  if (options?.includeChecks !== false) {
    checks = {
      latest: () =>
        track({
          records: [],
          appVersion: undefined,
          listed,
          state,
        }),
    } as unknown as Checks;
  }
  const realPlanService = createPlanService(
    {} as never,
    artifacts as never,
    checks,
  );
  const planService = {
    ...realPlanService,
    projectPlan: () =>
      track({ steps: options?.planSteps ?? [], updatedAt: null }),
  };

  mountPlanRoutes(
    app,
    planService as never,
    artifacts as never,
    { saveStoredValues: async () => undefined },
    undefined,
    checks,
  );

  return {
    app,
    stats: () => ({ maxInFlight, stepRunsCalls }),
  };
}

test("GET /:projectId/discover-context returns ArkType-valid context, queries slices in parallel, and filters ended plans", async () => {
  const endedPlan = [...READY_PLANS.entries()].find(
    ([, ends]) => ends === "filed:user_manual",
  );
  if (!endedPlan)
    throw new Error("expected a ready-made plan ending on filed:user_manual");
  const [endedHandle] = endedPlan;

  const { app, stats } = buildDiscoverApp({
    delayMs: 25,
    following: [endedHandle, "unended-custom-plan"],
    storedValues: { "stack.language": "TypeScript" },
    artifacts: [
      {
        kind: "user_manual",
        artifactId: "doc-1",
        title: "User Manual",
        version: 1,
        sha256: "a".repeat(64),
        filedAt: new Date(0).toISOString(),
      },
    ],
  });

  const res = await app.request("/proj-1/discover-context");
  expect(res.status).toBe(200);
  const body = DiscoverContext.assert(await res.json());
  expect(body.artifacts.artifacts).toHaveLength(1);
  expect(body.checks).toEqual([]);
  expect(body.following).toEqual(["unended-custom-plan"]);
  expect(body.plan.steps).toEqual([]);
  expect(body.values["stack.language"]).toBe("TypeScript");
  expect(stats().maxInFlight).toBeGreaterThanOrEqual(4);
  expect(stats().stepRunsCalls).toBe(0);
});

test("GET /:projectId/discover-context masks private values on the default path and omits large non-selection values when includeValues=false", async () => {
  const privateEntry = [...CATALOG.values.entries()].find(
    ([, declared]) => declared.private,
  );
  if (!privateEntry) throw new Error("expected a private declared value");
  const [privateKey] = privateEntry;

  const { app } = buildDiscoverApp({
    manages: false,
    storedValues: {
      [privateKey]: "secret-value",
      "brand.guidelines": "x".repeat(320 * 1024),
    },
  });

  const full = await app.request("/proj-1/discover-context");
  expect(full.status).toBe(200);
  const fullBody = DiscoverContext.assert(await full.json());
  expect(fullBody.values[privateKey]).toBeNull();
  expect(fullBody.values["brand.guidelines"]).toBe("x".repeat(320 * 1024));

  const compact = await app.request(
    "/proj-1/discover-context?includeValues=false",
  );
  expect(compact.status).toBe(200);
  const compactBody = DiscoverContext.assert(await compact.json());
  expect(Object.keys(compactBody.values)).toEqual(SELECTIONS);
  expect(compactBody.values["brand.guidelines"]).toBeUndefined();
});

test("GET /:projectId/discover-context evaluates plan steps with stepRuns and returns 503 when checks are unavailable", async () => {
  const { app, stats } = buildDiscoverApp({
    planSteps: [
      {
        id: "s1",
        title: "Create mockup",
        plugin: "designer",
        action: "mockup",
        input: {},
        askFirst: false,
      },
    ],
  });

  const ok = await app.request("/proj-1/discover-context");
  expect(ok.status).toBe(200);
  const okBody = DiscoverContext.assert(await ok.json());
  expect(okBody.plan.steps).toHaveLength(1);
  expect(stats().stepRunsCalls).toBe(1);

  const unavailable = buildDiscoverApp({ includeChecks: false });
  const res = await unavailable.app.request("/proj-1/discover-context");
  expect(res.status).toBe(503);
  const body = ErrorBody.assert(await res.json());
  expect(body.code).toBe("discover_context_unavailable");

  const invalid = await app.request(
    "/proj-1/discover-context?includeValues=invalid",
  );
  expect(invalid.status).toBe(400);
  const invalidBody = ErrorBody.assert(await invalid.json());
  expect(invalidBody.code).toBe("invalid_include_values");
});
