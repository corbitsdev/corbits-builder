import { join } from "node:path";
import { startServer } from "./app.ts";
import { isSingleUserMode, localBootTokenValue } from "./auth/local-session.ts";
import { mountMembers } from "./auth/members.ts";
import { Forwarder } from "./credentials/forward.ts";
import { CodexKeys, mountLogins } from "./credentials/logins.ts";
import { PluginCredentials } from "./credentials/plugin-credentials.ts";
import { Vault } from "./credentials/vault.ts";
import { mountVault } from "./credentials/vault-routes.ts";
import { migrate } from "./db/db.ts";
import { defaultDataDirectory, readEnv, readPort } from "./db/environment.ts";
import { migrateLegacyData } from "./db/migrate-legacy.ts";
import { migrateLegacyCredentials } from "./db/migrate-legacy-credentials.ts";
import { Store } from "./db/store.ts";
import { serveFiles } from "./projects/files.ts";
import { Projects } from "./projects/projects.ts";
import { mountTransfer } from "./projects/transfer.ts";
import { Settings } from "./settings/settings.ts";

const port = readPort("PORT", 8100);
const dataDirectory = defaultDataDirectory();

await migrate();
const initialStore = await Store.open();
await migrateLegacyData(initialStore, dataDirectory);
const filesServer = await serveFiles();
const vault = await Vault.open(join(dataDirectory, "vault.key"));
await migrateLegacyCredentials(vault);
// Where a person's browser reaches the server, which a plugin's provider sends them back to after a sign-in.
const publicURL = new URL(readEnv("SERVER_PUBLIC_URL") ?? `http://localhost:${String(port)}`);
const pluginCredentials = await PluginCredentials.open(vault, publicURL);
const forwarder = new Forwarder(pluginCredentials);
let projects: Projects | undefined;

const { server } = await startServer({ port, dataDirectory, store: initialStore }, (router, store) => {
  mountVault(router, vault);
  mountLogins(router, vault);
  mountMembers(router, store);
  pluginCredentials.mount(router, store);
  const settings = new Settings(store, vault, new CodexKeys(vault), pluginCredentials);
  settings.mount(router);
  projects = new Projects(store, settings, dataDirectory, forwarder);
  projects.mount(router);
  mountTransfer(router, store, settings, dataDirectory);
});
const bootToken = isSingleUserMode() ? localBootTokenValue() : undefined;
const readyURL =
  bootToken !== undefined
    ? `http://localhost:${String(port)}/?local_token=${bootToken}`
    : `http://localhost:${String(port)}`;
process.stdout.write(`Builder server is at ${readyURL}\n`);

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    void server.stop();
    void filesServer.stop();
    await projects?.stop();
  } finally {
    forwarder.stop();
    process.exit(0);
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void shutdown();
  });
}
