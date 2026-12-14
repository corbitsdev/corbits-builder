import { defineConfig } from "drizzle-kit";

// Builder's tables only, in schema `public`. Core's relations live in schema `core`, created by
// run-control's stores, so the generator never sees them.
export default defineConfig({
  dialect: "postgresql",
  schema: "./apps/hub/src/db/schema.ts",
  out: "./apps/hub/src/db/migrations",
  schemaFilter: ["public"],
});
