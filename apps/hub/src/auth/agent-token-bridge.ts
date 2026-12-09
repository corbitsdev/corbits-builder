import { type } from "arktype";
import {
  InstalledWorkflows,
  INSTALLED_WORKFLOWS_KEY,
  type SandboxToolchains,
} from "@corbits-builder/schemas/installed-workflows";
import { CheckRun } from "@corbits-builder/schemas/artifact";
import { projectCoordinator, runAction } from "../db/schema.ts";
import { declaredRun } from "@corbits-builder/plugin";
import { readJson } from "../lib/json.ts";
import { verifyAgentToken } from "@corbits/agent-token";
import { sha256 } from "@intx/crypto";
import { HUB_CONDITION_REGISTRY } from "@intx/authz";
import { createGrantStore, type createDB } from "@intx/db";
import {
  principal,
  tenant,
  workflowRun,
  workflowRunLaunchSpec,
} from "@intx/db/schema";
import {
  createRequireGrant,
  requireAuth,
  type TenantEnv,
  type AppEnv,
} from "@intx/hub-api";
import { and, eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { getLogger } from "@intx/log";
import type { Actor } from "../lib/actor.ts";
import { createCoordinatorRegistry } from "./coordinator-registry.ts";
import { projectResource } from "../projects/errors.ts";
import { spawnedWorkflowRole } from "../workflows/spawn-role.ts";
import { COORDINATOR } from "../workflows/coordinator-role.ts";
import { buildPackageLayout } from "../builds/package-layout.ts";
import { scopeWorkflows } from "../workflows/project-scope.ts";
import { coordinatorUpgrading } from "@corbits-builder/schemas/conversation";
import { opensNetwork } from "../config/preferences.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { projectValueStore, readStoredValues } from "../values/store.ts";
import { loadSettings } from "../settings/policy.ts";
import { isFirstBuild } from "../projects/app-repository.ts";
import {
  layoutForSidecar,
  placedProvisioner,
  type SidecarRoot,
} from "../provisioning/sidecar-root.ts";

const RouteScope = type.or("'hub'", "'tenant'", "'project'");
type RouteScope = typeof RouteScope.infer;

const RouteRole = type.or(
  "'native'",
  "'runtime'",
  "'handoff'",
  "'coordinator'",
  "'specialist'",
);
type RouteRole = typeof RouteRole.infer;

const RoutePolicy = type({
  scope: RouteScope,
  path: "string",
  methods: {
    "native?": "string[]",
    "runtime?": "string[]",
    "handoff?": "string[]",
    "coordinator?": "string[]",
    "specialist?": "string[]",
  },
  "ownCheck?": "boolean",
});
type RoutePolicy = typeof RoutePolicy.infer;

const StoredConfig = type("Record<string, unknown>");

const PresentedRun = type({
  id: "string",
  tenantId: "string",
  definitionId: "string",
  runId: "string",
});
type PresentedRun = typeof PresentedRun.infer;

type RunTokenLookup = {
  findByHash(
    tokenHash: Uint8Array,
  ): Promise<{ principalId: string } | undefined>;
};

const PROJECT_PATH = /^\/api\/tenants\/[^/]+\/projects\/([^/]+)/;
const NATIVE_RUN_TOKEN_PREFIX = "itx_run_";
const HELD_DEPLOY_MS = 30_000;
const SETTLE_RECHECK_MS = 1_000;
const log = getLogger(["corbits-builder", "agent-callback-auth"]);

// Plain path patterns: `:param` matches one non-empty segment, trailing `/*` matches any subpath.
// Native admission selects authentication; coordinator and specialist methods authorize requests.
const ROUTE_POLICY: readonly RoutePolicy[] = [
  {
    scope: "hub",
    path: "/api/workflow-project-scope",
    methods: { native: ["*"], runtime: ["GET"] },
  },
  {
    scope: "hub",
    path: "/api/tenants/:tenantId/projects/*",
    methods: { native: ["*"] },
  },
  {
    scope: "hub",
    path: "/api/tenants/:tenantId/workflows/deployments",
    methods: { handoff: ["POST"] },
  },
  {
    scope: "tenant",
    path: "/workflows/deployments",
    methods: { coordinator: ["POST"] },
  },
  { scope: "project", path: "", methods: { coordinator: ["GET"] } },
  { scope: "project", path: "/audit", methods: { coordinator: ["GET"] } },
  {
    scope: "project",
    path: "/artifacts",
    methods: { coordinator: ["GET", "POST"], specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/artifacts/:name",
    methods: { coordinator: ["GET"], specialist: ["GET"] },
  },
  {
    scope: "project",
    path: "/artifact-approvals",
    methods: { coordinator: ["POST"], specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/design-themes/run",
    methods: { specialist: ["GET"] },
  },
  {
    scope: "project",
    path: "/design-draft/previous",
    methods: { specialist: ["GET"] },
  },
  {
    scope: "project",
    path: "/app-repository",
    methods: { specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/app-repository/revoke",
    methods: { specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/app-repository/approved-packages",
    methods: { specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/app/archive",
    methods: { specialist: ["GET"] },
  },
  {
    scope: "project",
    path: "/app/build-archive",
    methods: { specialist: ["GET"] },
  },
  {
    scope: "project",
    path: "/app/folder",
    methods: { specialist: ["POST"] },
  },
  {
    scope: "project",
    path: "/run-values",
    methods: { specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/run-block",
    methods: { specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/run-block/end",
    methods: { specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/run-credentials/:name/key",
    methods: { specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/run-credentials/:name/bind",
    methods: { specialist: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/run-credentials/:name/revoke",
    methods: { specialist: ["GET", "POST"] },
  },
  { scope: "project", path: "/values", methods: { coordinator: ["GET"] } },
  {
    scope: "project",
    path: "/following",
    methods: { coordinator: ["GET", "POST"] },
  },
  {
    scope: "project",
    path: "/plan",
    methods: { coordinator: ["GET", "PUT"] },
  },
  {
    scope: "project",
    path: "/discover-context",
    methods: { coordinator: ["GET"] },
  },
  {
    scope: "project",
    path: "/resume-state/:workflow",
    methods: { coordinator: ["GET"] },
  },
  { scope: "project", path: "/runs", methods: { coordinator: ["GET"] } },
  { scope: "project", path: "/checks", methods: { coordinator: ["GET"] } },
  {
    scope: "project",
    path: "/mutations",
    methods: { coordinator: ["POST"] },
  },
  {
    scope: "project",
    path: "/run-concepts",
    methods: { coordinator: ["POST"] },
  },
  {
    scope: "project",
    path: "/work-admission",
    methods: { coordinator: ["POST"] },
  },
  {
    scope: "project",
    path: "/run-actions",
    methods: { coordinator: ["POST"] },
  },
  {
    scope: "project",
    path: "/check-runs",
    methods: { coordinator: ["POST"], specialist: ["POST"] },
    ownCheck: true,
  },
  {
    scope: "project",
    path: "/runs/:id/stop",
    methods: { coordinator: ["POST"] },
  },
];

function matchesPath(pattern: string, path: string): boolean {
  if (pattern === path) return true;
  const patternParts = pattern.split("/");
  const pathParts = path.split("/");
  const wildcard = patternParts.at(-1) === "*";
  let fixedCount = patternParts.length;
  if (wildcard) fixedCount = patternParts.length - 1;
  if (wildcard && pathParts.length < patternParts.length) return false;
  if (!wildcard && pathParts.length !== patternParts.length) return false;
  for (let i = 0; i < fixedCount; i++) {
    const expected = patternParts[i];
    const actual = pathParts[i];
    if (expected === undefined || actual === undefined) return false;
    if (expected.startsWith(":")) {
      if (actual.length === 0) return false;
      continue;
    }
    if (expected !== actual) return false;
  }
  return true;
}

function routesFor(scope: RouteScope, path: string | undefined) {
  if (path === undefined) return [];
  return ROUTE_POLICY.filter(
    (route) => route.scope === scope && matchesPath(route.path, path),
  );
}

function allows(
  routes: readonly RoutePolicy[],
  role: RouteRole,
  method: string,
) {
  return routes.some((route) => route.methods[role]?.includes(method));
}

function relativePath(path: string, base: string) {
  if (path.startsWith(base)) return path.slice(base.length);
  return undefined;
}

// The original collection check also admits an artifact whose name ends in a collection
// route, such as /artifacts/run-values. Keep that behavior without a second allowlist.
function specialistPost(path: string) {
  let suffix = path;
  while (suffix) {
    const routes = routesFor("project", suffix).filter(
      (route) => !route.ownCheck,
    );
    if (allows(routes, "specialist", "POST")) return true;
    const slash = suffix.indexOf("/", 1);
    if (slash < 0) return false;
    suffix = suffix.slice(slash);
  }
  return false;
}

let layoutPromise: ReturnType<typeof buildPackageLayout> | undefined;
const buildLayout = () =>
  // oxlint-disable-next-line promise/prefer-await-to-then
  (layoutPromise ??= buildPackageLayout().catch((error: unknown) => {
    layoutPromise = undefined;
    throw error;
  }));

// How code that began from an installed starter, by the project's stack.starter, prepares a fresh
// workspace: the command and what to do when it fails. Code that began from none declares nothing.
function declaredStack(values: Readonly<Record<string, unknown>>) {
  const name = values["stack.starter"];
  if (typeof name !== "string") return undefined;
  const starter = CATALOG.appStarters.get(name);
  return starter && { setup: starter.setup, setupFailed: starter.setupFailed };
}

// The replaced coordinator is stopped within about a second. Answering would hand its model a
// result to act on and talk about while it still runs, so the call stays open until the stop closes
// it; a stop that never comes ends in the same refusal a busy handoff gives.
async function heldUntilStopped(c: Context) {
  const closed = c.req.raw.signal;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, HELD_DEPLOY_MS);
    closed.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
  return c.json({ code: coordinatorUpgrading }, 409);
}

// Right after an approval the writer that filed the document is still finishing, so a coordinator
// replaced at once would be refused and retry in front of the person. The call waits for the
// specialists to settle and is handed off then; only a wait that outlasts the hold is refused.
async function settledHandoff(
  c: Context,
  check: () => Promise<"current" | "busy" | "handed_off">,
) {
  const until = Date.now() + HELD_DEPLOY_MS;
  let outcome = await check();
  while (
    outcome === "busy" &&
    Date.now() < until &&
    !c.req.raw.signal.aborted
  ) {
    await Bun.sleep(SETTLE_RECHECK_MS);
    outcome = await check();
  }
  return outcome;
}

// Product routes admit the itx_run_ token Interchange delivers on
// interchange.hub; this resolves that token to its run.
async function nativeRunIdentity(
  db: ReturnType<typeof createDB>["db"],
  runTokens: RunTokenLookup,
  bearer: string,
): Promise<PresentedRun | null> {
  const row = await runTokens.findByHash(await sha256(bearer));
  if (!row) return null;
  const [actor] = await db
    .select()
    .from(principal)
    .where(eq(principal.id, row.principalId))
    .limit(1);
  if (
    !actor ||
    actor.kind !== "workflow" ||
    actor.status !== "active" ||
    !actor.refId
  )
    return null;
  const [run] = await db
    .select({
      id: workflowRun.id,
      tenantId: workflowRun.tenantId,
      definitionId: workflowRun.definitionId,
      principalId: workflowRun.principalId,
    })
    .from(workflowRun)
    .where(eq(workflowRun.id, actor.refId))
    .limit(1);
  if (!run || run.tenantId !== actor.tenantId || run.principalId !== actor.id)
    return null;
  return {
    id: row.principalId,
    tenantId: actor.tenantId,
    definitionId: run.definitionId,
    runId: run.id,
  };
}

// Whether a specialist's run asks for a check of the plugin whose action started it, in the project
// it was started in: the done checks its director runs before its reply goes out. The body is read
// from a copy, so the route still reads it.
async function runsOwnCheck(
  db: ReturnType<typeof createDB>["db"],
  run: { runId: string; tenantId: string },
  projectId: string,
  request: Request,
) {
  const asked = CheckRun(await readJson(request.clone()));
  if (asked instanceof type.errors) return false;
  const [started] = await db
    .select({ plugin: runAction.plugin })
    .from(runAction)
    .where(
      and(
        eq(runAction.runId, run.runId),
        eq(runAction.tenantId, run.tenantId),
        eq(runAction.projectId, projectId),
      ),
    );
  return started?.plugin === asked.plugin;
}

export function createAgentTokenBridge(
  db: ReturnType<typeof createDB>["db"],
  // The toolchain folders every build sandbox reads, from the hub's environment.
  toolchains: SandboxToolchains,
  runTokens?: RunTokenLookup,
  upgrades?: {
    // Reinstalls a tenant whose stored packages predate this hub, so a run is never refused for it.
    install: (actor: Actor, projectId: string) => Promise<InstalledWorkflows>;
    handoff: (
      tenantId: string,
      runId: string,
    ) => Promise<"current" | "busy" | "handed_off">;
  },
  // By provisioner, where its sidecars hold this checkout when that is not where the hub runs it.
  sidecarRoots: ReadonlyMap<string, SidecarRoot> = new Map(),
) {
  const registry = createCoordinatorRegistry(db);
  // The paths a run's sandbox uses, on the copy of this checkout its sidecar holds.
  const layoutFor = async (runId: string) => {
    const layout = await buildLayout();
    const provisioner = await placedProvisioner(db, runId);
    if (provisioner === undefined) return layout;
    const root = sidecarRoots.get(provisioner);
    if (root === undefined) return layout;
    return layoutForSidecar(layout, root);
  };
  const authenticated = new WeakSet<Request>();
  const requireGrant = createRequireGrant({
    grantStore: createGrantStore(db),
    conditionRegistry: HUB_CONDITION_REGISTRY,
  });
  const resolve = async (runId: string) => {
    const binding = await registry.boundRun(runId);
    if (!binding || !binding.run.principalId) return null;
    const [actor] = await db
      .select()
      .from(principal)
      .where(
        and(
          eq(principal.id, binding.run.principalId),
          eq(principal.kind, "workflow"),
          eq(principal.refId, runId),
          eq(principal.tenantId, binding.run.tenantId),
          eq(principal.status, "active"),
        ),
      );
    if (!actor) return null;
    return { binding, actor };
  };
  const middleware: MiddlewareHandler<TenantEnv> = async (c, next) => {
    authenticated.delete(c.req.raw);
    const recordRefusal = (
      reason:
        | "bearer_missing"
        | "mixed_credentials"
        | "token_unverified"
        | "token_run_missing"
        | "token_tenant_mismatch",
    ) => {
      log.debug("Run token auth refused: {reason}", { reason });
    };
    const authorization = c.req.header("authorization");
    const bearer = authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!bearer) {
      recordRefusal("bearer_missing");
      return next();
    }
    if (c.req.header("cookie")) {
      recordRefusal("mixed_credentials");
      return c.json({ error: "unauthorized" }, 401);
    }
    const nativeBearer = bearer.startsWith(NATIVE_RUN_TOKEN_PREFIX);
    const hubRoutes = routesFor("hub", c.req.path);
    const runtimeScope = hubRoutes.some((route) => route.methods.runtime);
    let identity = null;
    if (!nativeBearer) identity = await verifyAgentToken(db, bearer);
    else if (allows(hubRoutes, "native", "*") && runTokens)
      identity = await nativeRunIdentity(db, runTokens, bearer);
    if (!identity) {
      if (nativeBearer && allows(hubRoutes, "handoff", c.req.method)) {
        let deployer = null;
        if (runTokens)
          deployer = await nativeRunIdentity(db, runTokens, bearer);
        if (deployer?.runId && deployer.tenantId === c.req.param("tenantId")) {
          if (upgrades) {
            const outcome = await settledHandoff(c, () =>
              upgrades.handoff(deployer.tenantId, deployer.runId),
            );
            if (outcome === "handed_off") return heldUntilStopped(c);
          }
        }
      }
      if (!nativeBearer) recordRefusal("token_unverified");
      return next();
    }
    if (nativeBearer) c.req.raw.headers.delete("authorization");
    const denied = () => c.json({ error: "unauthorized" }, 401);
    if (!identity.runId || c.req.header("cookie")) {
      recordRefusal("token_run_missing");
      return denied();
    }
    if (runtimeScope) {
      if (!nativeBearer || !allows(hubRoutes, "runtime", c.req.method))
        return denied();
      let binding = await registry.boundRun(identity.runId);
      let role = COORDINATOR.name;
      if (!binding) {
        const launch = await db.query.workflowRunLaunchSpec.findFirst({
          where: eq(workflowRunLaunchSpec.anchorRunId, identity.runId),
        });
        const spawned = spawnedWorkflowRole(launch?.frozenApprovalBundle);
        if (!launch || !spawned) return denied();
        role = spawned.name;
        const [invoker] = await db
          .select({ runId: projectCoordinator.runId })
          .from(projectCoordinator)
          .innerJoin(workflowRun, eq(workflowRun.id, projectCoordinator.runId))
          .where(
            and(
              eq(projectCoordinator.active, true),
              eq(workflowRun.tenantId, identity.tenantId),
              eq(workflowRun.principalId, launch.sourceAuthorityPrincipalId),
            ),
          );
        if (!invoker) return denied();
        binding = await registry.boundRun(invoker.runId);
      }
      if (!binding || binding.run.tenantId !== identity.tenantId)
        return denied();
      const row = await db.query.tenant.findFirst({
        where: eq(tenant.id, identity.tenantId),
      });
      if (!row) return denied();
      const config = StoredConfig(row.config);
      let installed: InstalledWorkflows | undefined;
      if (!(config instanceof type.errors)) {
        const stored = InstalledWorkflows(config[INSTALLED_WORKFLOWS_KEY]);
        if (!(stored instanceof type.errors)) installed = stored;
      }
      if (!installed && upgrades) {
        // An install records its actor as the creator of any package storage it makes, and
        // Interchange lends the coordinator what that creator holds, so it runs as the person who
        // deployed the coordinator, never as the run that asked.
        const [deployed] = await db
          .select({ person: workflowRunLaunchSpec.sourceAuthorityPrincipalId })
          .from(workflowRunLaunchSpec)
          .where(eq(workflowRunLaunchSpec.anchorRunId, binding.run.id));
        if (deployed)
          installed = await upgrades.install(
            { tenantId: row.id, principalId: deployed.person },
            binding.projectId,
          );
      }
      if (!installed) return denied();
      const { preferences } = await loadSettings(
        db,
        identity.tenantId,
        binding.projectId,
      );
      const values = await readStoredValues(
        projectValueStore(db, row.id, binding.projectId),
      );
      let run = declaredRun(values);
      // A stack.run that is not a run serves nothing here, so the coder still starts and can report one.
      if (run instanceof type.errors) {
        log.warn("The project's stack.run is not a run: {issues}", {
          projectId: binding.projectId,
          issues: run.summary,
        });
        run = undefined;
      }
      const [action] = await db
        .select({ plugin: runAction.plugin, action: runAction.action })
        .from(runAction)
        .where(eq(runAction.runId, identity.runId))
        .limit(1);
      return c.json({
        tenantId: row.id,
        domain: row.domain,
        projectId: binding.projectId,
        role,
        workflows: scopeWorkflows(installed),
        openNetwork: opensNetwork(preferences.value),
        toolchains,
        stack: declaredStack(values),
        run,
        firstBuild: isFirstBuild(action),
        build: await layoutFor(identity.runId),
      });
    }
    if (identity.tenantId !== c.req.param("tenantId")) {
      recordRefusal("token_tenant_mismatch");
      return denied();
    }
    const base = "/api/tenants/" + encodeURIComponent(identity.tenantId);
    // Spawned specialists have no project binding. Their native grants decide which artifacts they
    // may read and write, and whether they may download the saved app or a build of it, which is a
    // GET that changes nothing in the project. run-values reads and saves only what the run's own
    // plugin action reads and writes, which the hub checks for the run. run-block records and ends
    // only the calling run. run-credentials reads, makes, proves and revokes only a key the run's
    // own action provisions. app/folder writes only into the one folder of the app the run's own
    // action can write to. A specialist runs only its own plugin's checks.
    const project = c.req.path.match(PROJECT_PATH);
    let specialistRoutes: RoutePolicy[] = [];
    if (project)
      specialistRoutes = routesFor(
        "project",
        c.req.path.slice(project[0].length),
      );
    const ownCheck = specialistRoutes.some((route) => route.ownCheck);
    if (
      specialistRoutes.some((route) => route.methods.specialist) &&
      !(await registry.boundRun(identity.runId))
    ) {
      if (!nativeBearer) return denied();
      if (ownCheck) {
        const checkProject = project?.[1];
        if (
          !checkProject ||
          !allows(specialistRoutes, "specialist", c.req.method) ||
          !(await runsOwnCheck(
            db,
            { runId: identity.runId, tenantId: identity.tenantId },
            decodeURIComponent(checkProject),
            c.req.raw,
          ))
        )
          return denied();
      } else if (
        !allows(specialistRoutes, "specialist", c.req.method) &&
        !(c.req.method === "POST" && specialistPost(c.req.path))
      )
        return denied();
      const [actor] = await db
        .select()
        .from(principal)
        .where(
          and(
            eq(principal.id, identity.id),
            eq(principal.kind, "workflow"),
            eq(principal.status, "active"),
          ),
        );
      const tenantRow = await db.query.tenant.findFirst({
        where: eq(tenant.id, identity.tenantId),
      });
      if (!actor || !tenantRow) return denied();
      c.set("principal", actor);
      c.set("tenant", tenantRow);
      authenticated.add(c.req.raw);
      return next();
    }
    const binding = await registry.boundRun(identity.runId);
    if (
      !binding ||
      identity.tenantId !== c.req.param("tenantId") ||
      identity.tenantId !== binding.run.tenantId ||
      identity.definitionId !== binding.run.definitionId
    )
      return denied();
    const projectBase =
      base + "/projects/" + encodeURIComponent(binding.projectId);
    const coordinatorRoutes = [
      ...routesFor("project", relativePath(c.req.path, projectBase)),
      ...routesFor("tenant", relativePath(c.req.path, base)),
    ];
    if (!allows(coordinatorRoutes, "coordinator", c.req.method))
      return denied();
    const tenantRow = await db.query.tenant.findFirst({
      where: eq(tenant.id, identity.tenantId),
    });
    if (!tenantRow) return denied();
    c.set("tenant", tenantRow);
    const resolved = await resolve(identity.runId);
    if (!resolved || resolved.binding.projectId !== binding.projectId)
      return denied();
    c.set("principal", resolved.actor);
    return requireGrant(projectResource(binding.projectId), "manage")(
      c,
      async () => {
        authenticated.add(c.req.raw);
        await next();
      },
    );
  };
  const authenticateProject: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (authenticated.has(c.req.raw)) return next();
    return requireAuth(c, next);
  };
  return { middleware, authenticateProject, registry };
}
