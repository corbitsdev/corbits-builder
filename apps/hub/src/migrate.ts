import { migrateBuilderSchema } from "./db/migrate.ts";
import {
  readMigrationEnvironment,
  type MigrationEnvironment,
} from "./environment.ts";
import { errorCode } from "./request-error.ts";

export async function migrateDatabase(
  environment: MigrationEnvironment,
): Promise<void> {
  await migrateBuilderSchema(environment.migrationDatabase);
}

if (import.meta.main) {
  const environment = readMigrationEnvironment();
  try {
    await migrateDatabase(environment);
    console.log(JSON.stringify({ migrationsApplied: true }));
  } catch (error) {
    // The message can carry the database URL; the code, such as a SQLSTATE, cannot.
    console.error(
      JSON.stringify({ migrationsApplied: false, ...errorCode(error) }),
    );
    process.exitCode = 1;
  }
}
