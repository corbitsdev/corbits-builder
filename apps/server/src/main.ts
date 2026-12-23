import { join } from "node:path";
import { startServer } from "./app.ts";
import { isSingleUserMode, localBootTokenValue } from "./auth/local-session.ts";
import { mountMembers } from "./auth/members.ts";
import { Forwarder } from "./credentials/forward.ts";
import { ChatGptKeys, mountLogins } from "./credentials/logins.ts";
import { PluginCredentials } from "./credentials/plugin-credentials.ts";
import { Vault } from "./credentials/vault.ts";
import { mountVault } from "./credentials/vault-routes.ts";
import { closeDb, migrate } from "./db/db.ts";
import {
  defaultDataDirectory,
  env,
  readEnv,
  readPort,
} from "./db/environment.ts";
import {
  advertisedOrigin,
  claimDataDirectory,
  removeServerRuntime,
  writeServerRuntime,
} from "./db/server-runtime.ts";
import { Store } from "./db/store.ts";
import { mountDiagnostics } from "./diagnostics/diagnostics.ts";
import { mountDictation, type DictationHandle } from "./dictation.ts";
import { Notifications } from "./notifications/notifications.ts";
import { serveFiles } from "./projects/files.ts";
import { Projects } from "./projects/projects.ts";
import { mountTransfer } from "./projects/transfer.ts";
import { Settings } from "./settings/settings.ts";

const port = readPort("PORT", 8100);
const dataDirectory = defaultDataDirectory();

// One server per data folder: two would race each other's writes to the same databases. Importing
// db.ts has already opened builder.db, which is harmless: opening only sets WAL mode, the same for
// every process and made for many processes at once, and nothing is written before migrate().
const claim = await claimDataDirectory(dataDirectory);
if (claim === undefined) {
  process.stderr.write(
    `Another Builder server holds ${dataDirectory} but has not said where it listens. Wait for it to finish starting, or stop it.\n`,
  );
  process.exit(1);
}
if (!claim.owned) {
  process.stdout.write(`Builder server is already at ${claim.origin}\n`);
  process.exit(0);
}

await migrate();
const initialStore = await Store.open();
const vault = await Vault.open(join(dataDirectory, "vault.key"));
// Where a person's browser reaches the server, which a plugin's provider sends them back to after a sign-in.
const publicURL = new URL(
  readEnv("SERVER_PUBLIC_URL") ?? `http://localhost:${String(port)}`,
);
const pluginCredentials = await PluginCredentials.open(vault, publicURL);
const forwarder = new Forwarder(pluginCredentials);
const settings = new Settings(
  initialStore,
  vault,
  new ChatGptKeys(vault),
  pluginCredentials,
);
const projects = new Projects(initialStore, settings, dataDirectory, forwarder);
const notifications = new Notifications(
  initialStore,
  settings,
  projects.standings,
);
const filesServer = await serveFiles(projects.core());
let dictation: DictationHandle | undefined;

const { server } = await startServer(
  {
    port,
    dataDirectory,
    store: initialStore,
    core: () => projects.core(),
  },
  (router, store) => {
    mountVault(router, vault);
    mountLogins(router, vault);
    mountMembers(router, store);
    pluginCredentials.mount(router, store);
    settings.mount(router);
    notifications.mount(router);
    projects.mount(router);
    mountTransfer(router, store, settings, dataDirectory, projects.core());
    dictation = mountDictation(router, store, dataDirectory);
    mountDiagnostics(router, {
      store,
      settings,
      vault,
      credentials: pluginCredentials,
      dataDirectory,
      core: projects.core(),
    });
  },
);
const origin = advertisedOrigin(server.url);
const bootToken = isSingleUserMode() ? localBootTokenValue() : undefined;
const readyURL =
  bootToken !== undefined ? `${origin}/?local_token=${bootToken}` : origin;
await writeServerRuntime(dataDirectory, origin);
process.stdout.write(`Builder server is at ${readyURL}\n`);

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    // Until runs finish this process still owns the data folder and server.json still sends a second
    // start here, so it keeps answering.
    await projects.stop();
    await server.stop(true);
    await filesServer.stop(true);
  } finally {
    await removeServerRuntime(dataDirectory);
    dictation?.close();
    forwarder.stop();
    await closeDb();
    process.exit(0);
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    void shutdown();
  });
}

if (env.BUILDER_STOP_ON_STDIN_EOF === true) {
  process.stdin.on("end", () => {
    void shutdown();
  });
  process.stdin.resume();
}
