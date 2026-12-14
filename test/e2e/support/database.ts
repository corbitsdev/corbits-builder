import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

// The Postgres server every test that needs a database creates its own on: a URL whose database is
// the one to connect to while creating and dropping them. Unset, those tests skip or refuse to start.
export const PG_TEST_URL = process.env["PG_TEST_URL"] || undefined;

// Every test database carries this prefix, so a test only ever creates and drops a database of its
// own and never one a developer works in.
const TEST_DATABASE_PREFIX = "builder_core_test_";

/**
 * An empty database on PG_TEST_URL's server, named for the suite that asked for it: its URL, the
 * hub's DB_* environment for it, its connection settings, and a drop that removes it.
 */
export async function createTestDatabase(suite: string) {
  if (PG_TEST_URL === undefined)
    throw new Error(
      "PG_TEST_URL is not set: name a Postgres server the tests may create databases on (docs/DEV.md, Tests)",
    );
  const server = new URL(PG_TEST_URL);
  const name = `${TEST_DATABASE_PREFIX}${suite}_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const admin = () => postgres(PG_TEST_URL, { max: 1, onnotice: () => {} });
  const createSql = admin();
  try {
    await createSql.unsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await createSql.end();
  }
  const url = new URL(server.href);
  url.pathname = `/${name}`;
  const connection = {
    host: server.hostname,
    port: Number(server.port || "5432"),
    user: decodeURIComponent(server.username),
    password: decodeURIComponent(server.password),
    database: name,
    ssl: false,
  };
  return {
    name,
    url: url.href,
    env: {
      DB_HOST: connection.host,
      DB_PORT: String(connection.port),
      DB_USER: connection.user,
      DB_PASSWORD: connection.password,
      DB_NAME: name,
      DB_SSL: "false",
    },
    connection,
    async drop() {
      const dropSql = admin();
      try {
        await dropSql.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      } finally {
        await dropSql.end();
      }
    },
  };
}

export type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>;

/** A drizzle handle on a test database's Builder tables, and the close that ends its connection. */
export function openTestDb(connection: TestDatabase["connection"]) {
  const client = postgres({ ...connection, max: 2, onnotice: () => {} });
  return Object.assign(drizzle(client), { close: () => client.end() });
}
