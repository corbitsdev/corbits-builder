// The project's plain store of values: the project row's values column, read whole and merged into
// one value at a time.
import { eq, sql } from "drizzle-orm";
import type { DatabaseExecutor } from "../db/index.ts";
import { project } from "../db/schema.ts";

/** The project's stored values, the one way they are read. */
export async function readStoredValues(
  db: DatabaseExecutor,
  projectId: string,
): Promise<Readonly<Record<string, unknown>>> {
  const [row] = await db
    .select({ values: project.values })
    .from(project)
    .where(eq(project.id, projectId));
  return row?.values ?? {};
}

/**
 * The one write into the project's store: each value replaces the one of its name, the rest stay.
 * The executor may be a transaction the merge belongs to.
 */
export async function mergeProjectValues(
  db: DatabaseExecutor,
  projectId: string,
  values: Readonly<Record<string, unknown>>,
) {
  await db
    .update(project)
    .set({ values: sql`${project.values} || ${JSON.stringify(values)}::jsonb` })
    .where(eq(project.id, projectId));
}
