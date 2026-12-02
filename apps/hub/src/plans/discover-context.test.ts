import { expect, test } from "bun:test";
import { type } from "arktype";
import { Hono } from "hono";
import type { TenantEnv } from "@intx/hub-api";
import { DiscoverContext } from "@corbits-builder/schemas/plan";
import type { ArtifactList } from "@corbits-builder/schemas/artifact";
import { ProjectError } from "../projects/errors.ts";
import { CATALOG, SELECTIONS } from "../plugins/catalog.ts";
import type { Checks } from "../plugins/checks.ts";
import { createPlanService } from "./service.ts";
import { mountPlanRoutes } from "./routes.ts";

const ErrorBody = type({ code: "string", "+": "ignore" });
const EMPTY_ARTIFACTS: ArtifactList = {
  artifacts: [],
  inFlight: [],
  failed: [],
  awaitingApproval: [],
  appBuilt: false,
  preferences: {},
  preferenceGuidance: [],
};

function buildDiscoverApp(options?: {
  delayMs?: number;
  manages?: boolean;
  storedValues?: Record<string, unknown>;
  includeChecks?: boolean;
}) {
  const delayMs = options?.delayMs ?? 0;
  let inFlight = 0;
  let maxInFlight = 0;
  let managesCalls = 0;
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

  const state = {
    styles: undefined,
    stored: options?.storedValues ?? {},
    materials: [],
  };
  const artifacts = {
    projectFollowing: () => track([]),
    managesProject: () => {
      managesCalls += 1;
      return track(options?.manages ?? true);
    },
  };
  let checks: Checks | undefined;
  if (options?.includeChecks !== false) {
    checks = {
      latest: () =>
        track({
          records: [],
          appVersion: undefined,
          listed: EMPTY_ARTIFACTS,
          state,
        }),
    } as unknown as Checks;
  }
  const planService = {
    ...createPlanService({} as never, artifacts as never, checks),
    projectPlan: () => track({ steps: [], updatedAt: null }),
  };

  mountPlanRoutes(
    app,
    planService as never,
    artifacts as never,
    { saveStoredValues: async () => undefined },
    undefined,
    checks,
  );

  return { app, stats: () => ({ maxInFlight, managesCalls }) };
}

test("GET /:projectId/discover-context batches slices in parallel, masks private values, and trims to selections when includeValues=false", async () => {
  const privateEntry = [...CATALOG.values.entries()].find(
    ([, declared]) => declared.private,
  );
  if (!privateEntry) throw new Error("expected a private declared value");
  const [privateKey] = privateEntry;

  const { app, stats } = buildDiscoverApp({
    delayMs: 25,
    manages: false,
    storedValues: {
      [privateKey]: "secret-value",
      "stack.language": "TypeScript",
    },
  });

  const full = await app.request("/proj-1/discover-context");
  expect(full.status).toBe(200);
  const fullBody = DiscoverContext.assert(await full.json());
  expect(fullBody.values[privateKey]).toBeNull();
  expect(fullBody.values["stack.language"]).toBe("TypeScript");
  expect(stats().maxInFlight).toBeGreaterThanOrEqual(4);
  expect(stats().managesCalls).toBe(1);

  const compact = await app.request(
    "/proj-1/discover-context?includeValues=false",
  );
  expect(compact.status).toBe(200);
  const compactBody = DiscoverContext.assert(await compact.json());
  expect(Object.keys(compactBody.values)).toEqual(SELECTIONS);
  expect(compactBody.values["stack.language"]).toBeUndefined();
  expect(stats().managesCalls).toBe(1);
});

test("GET /:projectId/discover-context rejects invalid includeValues with 400 and returns 503 when checks are unavailable", async () => {
  const { app } = buildDiscoverApp();
  const invalid = await app.request(
    "/proj-1/discover-context?includeValues=invalid",
  );
  expect(invalid.status).toBe(400);
  expect(ErrorBody.assert(await invalid.json()).code).toBe(
    "invalid_include_values",
  );

  const unavailable = buildDiscoverApp({ includeChecks: false });
  const res = await unavailable.app.request("/proj-1/discover-context");
  expect(res.status).toBe(503);
  expect(ErrorBody.assert(await res.json()).code).toBe(
    "discover_context_unavailable",
  );
});
