// Every route the hub serves, on one Hono app: the person-facing API under /api, the Core executor
// binding and the delta relay under /internal, the OpenAPI document and the web UI.
import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { Node } from "@corbits-builder/run-control";
import type {
  CredentialCipher,
  Vault,
} from "@corbits-builder/credential-vault";
import {
  actorOf,
  authorization,
  resolveTenant,
  sessionMiddleware,
  type GetSession,
} from "../access/index.ts";
import {
  createMemberRoutes,
  createMembershipRoutes,
  createRoleRoutes,
} from "../access/routes.ts";
import { mountAnswerRoutes } from "../answers/routes.ts";
import type { Answer } from "../answers/answer.ts";
import type { ArtifactService } from "../artifacts/service.ts";
import type { createProjectAuditService } from "../audit/service.ts";
import { mountDesignThemeRoutes } from "../artifacts/design-themes.ts";
import { mountArtifactRoutes } from "../artifacts/routes.ts";
import { mountProjectAuditRoutes } from "../audit/routes.ts";
import type { createHubAuth } from "../auth.ts";
import { createAuthMethodsRoutes } from "../auth-methods.ts";
import { createAvailabilityRoutes } from "../availability.ts";
import type { ProductConfig } from "../config/index.ts";
import { settingsWording } from "../config/settings.ts";
import { signInWording } from "../config/sign-in.ts";
import {
  createModelLoginRoutes,
  modelLoginProviders,
} from "../credentials/model-logins.ts";
import { startTokenRefresher } from "../credentials/refresher.ts";
import {
  createCredentialRoutes,
  createPersonServerKeyRoutes,
} from "../credentials/routes.ts";
import {
  createPluginSignInCallback,
  createPluginSignInRoutes,
} from "../credentials/sign-in-routes.ts";
import {
  createPluginSignIns,
  signInCredentials,
} from "../credentials/sign-ins.ts";
import type { HubEnvironment } from "../environment.ts";
import { createInvitationRoutes } from "../invitations/routes.ts";
import type { LiveApps } from "../live-app/runner.ts";
import {
  correlationMiddleware,
  requestContext,
} from "../middleware/correlation.ts";
import { mountHubOpenAPI } from "../openapi.ts";
import { mountPlanRoutes } from "../plans/routes.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { mountCheckRoutes, type Checks } from "../plugins/checks.ts";
import { createProductRoutes } from "../product.ts";
import { RequestError } from "./errors.ts";
import { renderProjectError } from "./refusal.ts";
import type { ProjectAccess } from "../projects/project-access.ts";
import type { ProjectRuns } from "../projects/project-runs.ts";
import {
  createProjectRoutes,
  type ProjectImports,
} from "../projects/routes.ts";
import type { PlanService } from "../plans/service.ts";
import type { HubServices } from "../services.ts";
import type { MergeValues } from "../values/save.ts";
import type { ServerKeys } from "../credentials/server-keys.ts";
import { requestErrorMetadata } from "../request-error.ts";
import { mountApprovalRoutes } from "../runs/approvals.ts";
import type { DeltaBus } from "../runs/delta-bus.ts";
import { createDeltaRelay } from "../runs/delta-relay.ts";
import { mountRunRoutes } from "../runs/routes.ts";
import { createSettingsRoutes } from "../settings/routes.ts";
import { mountValueRoutes } from "../values/routes.ts";
import { mountWebUi } from "../web-ui.ts";
import { createWorkspaceRoutes } from "../workspaces.ts";
import { getLogger } from "@corbits-builder/log";

const log = getLogger(["corbits-builder", "hub", "http"]);

const TENANT = "/api/tenants/:tenantId";
// A project write re-runs the checks it made stale; the checks' own routes only record runs.
const CHECK_PATH = /\/check(?:s|-runs)(?:\/|$)/u;

/** What the routes call of the composed hub. */
export type RoutedHub = {
  readonly services: HubServices;
  readonly installRootId: string;
  readonly vault: Vault;
  readonly cipher: CredentialCipher;
  readonly grants: ProjectAccess;
  readonly projectRuns: ProjectRuns;
  readonly artifacts: ArtifactService;
  readonly checks: Checks;
  readonly plans: PlanService;
  readonly merge: MergeValues;
  readonly answer: Answer;
  readonly imports: ProjectImports;
  readonly serverKeys: ServerKeys;
  readonly audit: ReturnType<typeof createProjectAuditService>;
};

export type HubRouteDeps = {
  environment: HubEnvironment;
  config: ProductConfig;
  version: string;
  node: Node;
  /** The hub's fan-out of live model output, which the run streams read and the relay feeds. */
  deltas: DeltaBus;
  hub: RoutedHub;
  auth: ReturnType<typeof createHubAuth>;
  getSession: GetSession;
  sessionCookieName: string;
  liveApps: LiveApps;
  notifyInvitation?:
    | ((email: string, path: string, expiresAt: string) => Promise<void>)
    | undefined;
};

/**
 * Mounts every route; `close` stops the token refresher the sign-in routes rely on and cancels the
 * model sign-ins still pending.
 */
export function mountHubRoutes(app: Hono, deps: HubRouteDeps) {
  const { environment, hub, node } = deps;
  const { services } = hub;
  const db = services.db;

  app.use(correlationMiddleware());
  // The executor binding the external worker decides runs through, authenticated by Core with
  // the worker's token, and the relay its live model output comes back on. Mounted before the
  // session middleware: a worker carries no person's session.
  app.all("/internal/core/*", (c) => node.binding(c.req.raw));
  app.post(
    "/internal/deltas/:runId",
    createDeltaRelay({ node, deltas: deps.deltas }),
  );
  app.use(deps.liveApps.proxy.refuseAppOrigins);
  app.use(sessionMiddleware(deps.getSession));

  app.route("/api/integrations", createAuthMethodsRoutes(deps.auth.methods));
  app.all("/api/auth/*", (c) => deps.auth.handler(c.req.raw));
  app.route("/api/me", createMembershipRoutes(db.db));
  app.route("/api/workspaces", createWorkspaceRoutes(db.db, hub.installRootId));
  // Every route under a tenant acts for a signed-in member of it.
  app.use(`${TENANT}/*`, resolveTenant(db.db));
  const invitations = createInvitationRoutes({
    db: db.db,
    publicURL: environment.publicURL,
    notify: deps.notifyInvitation,
  });
  app.route(`${TENANT}/invitations`, invitations.management);
  app.route("/api/invitations", invitations.recipient);
  app.route(`${TENANT}/roles`, createRoleRoutes(db.db));
  app.route(`${TENANT}/members`, createMemberRoutes(db.db));

  const tenantRuns = app.basePath(TENANT);
  mountRunRoutes(tenantRuns, {
    db,
    runs: services.runs,
    deltas: deps.deltas,
    access: services.access,
    coordinators: services.coordinators,
  });
  mountApprovalRoutes(tenantRuns, {
    db,
    runs: services.runs,
    access: services.access,
    approvals: services.approvals,
  });

  app.route(
    `${TENANT}/projects`,
    createProjectRoutes({
      services,
      liveApps: deps.liveApps.runner,
      imports: hub.imports,
      afterWrite: (c, projectId) => {
        if (CHECK_PATH.test(c.req.path)) return;
        void hub.checks.changed(actorOf(c), projectId);
      },
      features: (projects) => {
        mountArtifactRoutes(projects, hub.artifacts, {
          answer: hub.answer,
          runs: hub.projectRuns,
        });
        mountDesignThemeRoutes(projects, hub.grants);
        mountPlanRoutes(
          projects,
          hub.plans,
          hub.artifacts,
          hub.projectRuns,
          hub.merge,
          hub.checks,
        );
        mountValueRoutes(projects, {
          artifacts: hub.artifacts,
          runs: hub.projectRuns,
          merge: hub.merge,
        });
        mountCheckRoutes(projects, hub.checks);
        mountAnswerRoutes(projects, hub.answer);
        mountProjectAuditRoutes(projects, hub.audit);
      },
    }),
  );
  app.route(`${TENANT}/product`, createProductRoutes(deps.config));
  if (settingsWording.enabled)
    app.route(
      `${TENANT}/settings`,
      createSettingsRoutes({
        db: db.db,
        vault: hub.vault,
        cipher: hub.cipher,
        installRootId: hub.installRootId,
      }),
    );
  app.route(TENANT, createCredentialRoutes({ db: db.db, cipher: hub.cipher }));
  const modelProviders = modelLoginProviders();
  const modelLogins = createModelLoginRoutes({
    db: db.db,
    cipher: hub.cipher,
    providers: modelProviders,
  });
  app.route(TENANT, modelLogins.routes);
  app.route(
    TENANT,
    createPersonServerKeyRoutes({
      serverKeys: hub.serverKeys,
      credentials: CATALOG.credentials,
    }),
  );
  const pluginSignIns = createPluginSignIns({
    db: db.db,
    cipher: hub.cipher,
    credentials: signInCredentials(CATALOG.credentials),
    publicURL: environment.publicURL,
    clientName: signInWording(deps.config.naming.productName).clientName,
    allowed: async (actor, resource, action) =>
      (await authorization(db.db, actor))(resource, action),
  });
  app.route(TENANT, createPluginSignInRoutes(pluginSignIns));
  app.route(
    "/",
    createPluginSignInCallback(pluginSignIns, {
      productName: deps.config.naming.productName,
    }),
  );
  app.route(
    `${TENANT}/availability`,
    createAvailabilityRoutes({
      db: db.db,
      vault: hub.vault,
    }),
  );
  const tokenRefresher = startTokenRefresher({
    db: db.db,
    cipher: hub.cipher,
    models: modelProviders,
    signIns: pluginSignIns.refreshers,
  });

  mountHubOpenAPI(app, {
    config: deps.config,
    version: deps.version,
    securitySchemes: {
      sessionCookie: {
        type: "apiKey",
        in: "cookie",
        name: deps.sessionCookieName,
      },
      deviceBearer: { type: "http", scheme: "bearer" },
    },
  });
  if (environment.HUB_WEB_DIR) mountWebUi(app, environment.HUB_WEB_DIR);
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof RequestError) return renderProjectError(c, error);
    log.error("Hub request failed", requestErrorMetadata(error));
    return c.json(
      {
        error: "internal_error",
        correlationId: requestContext.getStore()?.["correlationId"],
      },
      500,
    );
  });

  return {
    close: () => {
      tokenRefresher.stop();
      modelLogins.close();
    },
  };
}
