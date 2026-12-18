// The hub process's composition root: the Core node, the delta bus, the features only routes call,
// the routes and, unless the hub runs its worker apart, the embedded agent worker. The services the
// routes and the worker's tools share are hub-services.ts's.
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { getLogger } from "@corbits-builder/log";
import { createNode, type Node } from "@corbits-builder/run-control";
import { version } from "../package.json";
import { joinInstallRoot, type GetSession } from "./access/index.ts";
import { seedServerProviderKeys } from "./credentials/server-provider-keys.ts";
import { createAccessService } from "./projects/access.ts";
import { createAnswer } from "./answers/answer.ts";
import { gateClaims } from "./answers/claims.ts";
import { screenEffects } from "./answers/effects.ts";
import { createProjectAuditService } from "./audit/service.ts";
import { createHubAuth, GOOGLE_EMULATE_DEFAULT_CLIENT } from "./auth.ts";
import { createAuthEmail } from "./auth-email.ts";
import { createProductConfig } from "./config/index.ts";
import { serverProviderKeys } from "./config/install-root.ts";
import { createDatabase } from "./db/index.ts";
import type { HubEnvironment } from "./environment.ts";
import { errorMetadata } from "./request-error.ts";
import { mountHubRoutes } from "./http/routes.ts";
import { createLiveAppProxy } from "./live-app/proxy.ts";
import { createLiveAppRunner, type LiveApps } from "./live-app/runner.ts";
import { authorizeLiveApp } from "./live-app/authorize.ts";
import { CATALOG, catalogFor } from "./plugins/catalog.ts";
import type { ProjectImports } from "./projects/routes.ts";
import { createDeltaBus, logSettling } from "./runs/delta-bus.ts";
import { followLiveRuns } from "./runs/live-runs.ts";
import { createHubServices, type HubComposition } from "./hub-services.ts";
import { roleOf } from "./runs/run-roles.ts";
import { createSettingsService } from "./settings/service.ts";
import { createRunExport } from "./telemetry/run-export.ts";
import { createRunSpans } from "./telemetry/run-spans.ts";
import { createRunTracing } from "./telemetry/run-tracing.ts";
import { createAgentWorker } from "./worker/index.ts";

const log = getLogger(["corbits-builder", "hub"]);

/** The features only the routes call: answering a gate, importing a project, its audit. */
function routedFeatures(hub: HubComposition) {
  const { db, runs, access, coordinators } = hub.services;
  const { artifacts } = hub;
  const answer = createAnswer({
    runs,
    access,
    coordinators,
    claims: gateClaims(db),
    screens: async (projectId) =>
      catalogFor(
        await artifacts.projectState(await hub.hostActor(projectId), projectId),
      ).screens,
    effects: screenEffects({
      artifacts,
      runs: hub.projectRuns,
      merge: hub.merge,
      plans: hub.plans,
      settings: createSettingsService(db.db),
    }),
  });
  // An imported project's documents and materials, approved ones recorded as the person's.
  const imports: ProjectImports = {
    async file(caller, projectId, file) {
      for (const { approved, ...document } of file.documents) {
        const { artifact } = await artifacts.write(caller, projectId, document);
        if (approved)
          await artifacts.recordApproval(caller, projectId, artifact);
      }
      for (const material of file.materials ?? [])
        await artifacts.fileMaterial(caller, projectId, material);
    },
  };
  return {
    answer,
    imports,
    audit: createProjectAuditService({ db, access }),
  };
}

/**
 * The hub process: the database, the Core node, the services, the routes and, unless the worker
 * runs apart (WORKER_MODE=external), the embedded agent worker started by `start`.
 */
export async function createHubRuntime(
  env: HubEnvironment,
  testing?: { toolReplay?: string | undefined },
) {
  const db = createDatabase(env.database);
  const config = createProductConfig(env);
  const authEmail = createAuthEmail(env, config);
  let node: Node | undefined;
  let following: { dispose(): Promise<void> } | undefined;
  try {
    await db.db.execute(sql`select 1`);
    const opened = await createNode({
      databaseUrl: env.databaseUrl,
      schema: "core",
      workerTokens: env.workerTokens,
      onError: (error, runId) =>
        log.error("The Core node reported an error", {
          ...(runId === undefined ? {} : { runId }),
          errorType: error instanceof Error ? error.name : "UnknownError",
        }),
    });
    node = opened;
    const deltas = createDeltaBus();

    // Local development: the loopback emulator answers for Google with seeded users, so the
    // sign-in flow runs without real Google credentials. Real credentials take precedence.
    const emulateBaseUrl = env.GOOGLE_EMULATE_URL;
    const google = emulateBaseUrl
      ? {
          clientId:
            env.GOOGLE_CLIENT_ID ?? GOOGLE_EMULATE_DEFAULT_CLIENT.clientId,
          clientSecret:
            env.GOOGLE_CLIENT_SECRET ??
            GOOGLE_EMULATE_DEFAULT_CLIENT.clientSecret,
          emulateBaseUrl,
        }
      : env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          }
        : undefined;
    // The install root is made by the services below, before any person can sign up.
    let installRootId = "";
    const auth = createHubAuth(db.db, {
      onUserCreated: (userId) => joinInstallRoot(db.db, installRootId, userId),
      baseURL: env.baseURL,
      secret: env.BETTER_AUTH_SECRET,
      trustedOrigins: [
        ...new Set([
          new URL(env.baseURL).origin,
          env.publicURL.origin,
          env.uiOrigin,
        ]),
      ],
      device: {
        verificationUri: new URL("/device", env.publicURL.origin).toString(),
      },
      ...(env.AUTH_ALLOWED_EMAILS
        ? { allowedEmails: env.AUTH_ALLOWED_EMAILS }
        : {}),
      ...(authEmail ? { email: authEmail } : {}),
      ...(google ? { google } : {}),
    });
    const getSession: GetSession = async (headers) => {
      const result = await auth.api.getSession({ headers });
      return result ? { user: result.user, session: result.session } : null;
    };
    const sessionCookieName = (await auth.$context).authCookies.sessionToken
      .name;
    const access = createAccessService(db.db);
    const liveAppProxy = createLiveAppProxy({
      hostname: env.HOST,
      ports: env.LIVE_APP_PORTS,
      publicOrigin: new URL(env.uiOrigin),
      hubCookiePrefix: sessionCookieName.split(".")[0] + ".",
      authorize: authorizeLiveApp({
        personOf: async (request) =>
          (await getSession(request.headers))?.user.id,
        authorizeProject: access.authorizeProject,
      }),
    });
    const liveApps: LiveApps = {
      proxy: liveAppProxy,
      runner: createLiveAppRunner({
        dataDir: env.HUB_DATA_DIR,
        lastUsed: liveAppProxy.lastUsed,
        onStop: liveAppProxy.withdraw,
      }),
    };
    const hub = await createHubServices(
      env,
      { db, runs: opened.control, access, deltas },
      // oxlint-disable-next-line corbits-builder/no-tool-replay
      { liveApps, toolReplay: testing?.toolReplay },
    );
    installRootId = hub.installRootId;
    await seedServerProviderKeys(
      db.db,
      hub.vault,
      hub.installRootId,
      serverProviderKeys(env),
    );

    const runExport = createRunExport(env);
    const runTracing = runExport
      ? createRunTracing({
          runSpans: createRunSpans({
            captureContent:
              env.OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT,
          }),
          runExport,
          roleOf: (record) => roleOf(db, record),
        })
      : undefined;
    // One follow of each live run feeds both: settling the live text its model calls left, and
    // the run's trace.
    following = followLiveRuns(opened.control, [
      logSettling(deltas, (error, runId) =>
        log.error("Settling live model output failed", {
          ...(runId === undefined ? {} : { runId }),
          ...errorMetadata(error),
        }),
      ),
      ...(runTracing ? [runTracing.follower] : []),
    ]);

    const routed = { ...hub, ...routedFeatures(hub) };
    const app = new Hono();
    const mounted = mountHubRoutes(app, {
      environment: env,
      config,
      version,
      node: opened,
      deltas,
      hub: routed,
      auth,
      getSession,
      sessionCookieName,
      liveApps,
      notifyInvitation: authEmail?.notifyInvitation,
    });

    let worker: Awaited<ReturnType<typeof createAgentWorker>> | undefined;
    return {
      app,
      hostname: env.HOST,
      port: env.PORT,
      services: hub.services,
      // The composition the routes and the worker's tools call, for a test that calls it as they do.
      features: routed,
      installRootId: hub.installRootId,
      async start() {
        if (env.WORKER_MODE !== "embedded") return;
        worker = await createAgentWorker(
          hub.worker,
          CATALOG,
          opened.connect(),
          { concurrency: env.WORKER_CONCURRENCY },
        );
      },
      // Every step runs even when one before it fails, so the node and the pool always close and a
      // signalled process can exit; the failures are thrown together afterwards.
      async close() {
        const failures: unknown[] = [];
        for (const step of [
          () => mounted.close(),
          () => worker?.[Symbol.asyncDispose](),
          () => liveApps.runner.close(),
          () => liveApps.proxy.close(),
          () => following?.dispose(),
          () => runTracing?.shutdown(),
          () => runExport?.shutdown(),
          () => hub.close(),
          () => opened[Symbol.asyncDispose](),
          () => authEmail?.close(),
          () => db.close(),
        ])
          try {
            await step();
          } catch (error) {
            failures.push(error);
          }
        if (failures.length > 0)
          throw new AggregateError(failures, "Hub shutdown failed");
      },
    };
  } catch (error) {
    await following?.dispose();
    await node?.[Symbol.asyncDispose]();
    authEmail?.close();
    await db.close();
    throw error;
  }
}
