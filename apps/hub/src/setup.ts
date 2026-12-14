import { getLogger } from "@corbits-builder/log";
import { createChildTenant } from "./access/index.ts";
import { createHubRuntime } from "./app.ts";
import { bootstrapMembership } from "./bootstrap.ts";
import { readSetupEnvironment, type SetupEnvironment } from "./environment.ts";
import { setupHubLogging } from "./logging.ts";
import { migrateDatabase } from "./migrate.ts";
import { requestErrorMetadata } from "./request-error.ts";

export async function runSetup(environment: SetupEnvironment) {
  await setupHubLogging(environment);
  await migrateDatabase(environment);
  // The runtime is never started: setup needs its routes and services, not its worker.
  const runtime = await createHubRuntime(environment);
  try {
    // Sign-in goes through the app's routes as any HTTP client would; the workspace is made through
    // access, as the workspaces route makes one, but with the slug the operator chose.
    await bootstrapMembership(
      environment.bootstrap,
      async ({ userId, name, slug }) => {
        await createChildTenant(runtime.services.db.db, {
          kind: "workspace",
          parentId: runtime.installRootId,
          name,
          slug,
          userId,
        });
      },
      async (url, init) => runtime.app.fetch(new Request(url.toString(), init)),
    );
  } finally {
    await runtime.close();
  }
}

if (import.meta.main) {
  // The operator's explicit bootstrap identity is checked with the rest before the DB changes.
  const environment = readSetupEnvironment();
  try {
    await runSetup(environment);
    console.log(
      JSON.stringify({
        setupReady: true,
        authenticated: true,
        membershipReady: true,
      }),
    );
  } catch (error) {
    getLogger(["corbits-builder", "hub", "setup"]).warn(
      "Setup failed",
      requestErrorMetadata(error),
    );
    console.error(JSON.stringify({ setupReady: false }));
    process.exitCode = 1;
  }
}
